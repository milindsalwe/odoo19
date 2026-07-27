import { Plugin } from "@html_editor/plugin";
import { hasTextColorClass } from "@html_editor/utils/color";
import { childNodes, selectElements } from "@html_editor/utils/dom_traversal";
import { getImageSrc } from "@html_editor/utils/image";
import { loadImage, loadImageInfo } from "@html_editor/utils/image_processing";
import { parseCssValue } from "@mail/convert_inline/css_parsers";
import { registry } from "@web/core/registry";
import { extractGradientData } from "@web/core/utils/colors";
import { generateHTMLId } from "@web/core/utils/strings";
import {
    computeEmailImageChecksum,
    normalizeDimensions,
    normalizePosition,
} from "./email_image_checksum_generator";
import { rpc } from "@web/core/network/rpc";

const SVG_MIMETYPE = "image/svg+xml";
const WEBP_MIMETYPE = "image/webp";
const FORBIDDEN_EMAIL_MIMETYPE = new Set([SVG_MIMETYPE, WEBP_MIMETYPE]);
const SVG_EXCLUSIVE_ATTRIBUTES = new Set(["viewBox", "preserveAspectRatio", "x", "y"]);

export class EmailImageFormatPlugin extends Plugin {
    static id = "emailImageFormat";
    static dependencies = ["imagePostProcess", "imageSave"];
    static shared = ["sanitizeImages"];
    static defaultConfig = {
        // TODO EGGMAIL: if transparency usage can be detected, prefer JPEG over PNG
        // currently there is no transparency detection logic, so PNG is used by default.
        // PNG is the default image format to preserve transparency.
        defaultImageMimetype: "image/png",
    };
    resources = {
        before_clean_for_save_with_pending_images_handlers: this.setImageIdentity.bind(this),
        system_attributes: ["data-oe-nodeid"],
    };

    setup() {
        this.elToNodeid = new WeakMap();
        this.initializeChecksumCache();
    }

    initializeChecksumCache() {
        this.checksumCache = new Map();
        for (const el of this.editable.querySelectorAll(
            "[data-email-image-src][data-email-image-checksum]"
        )) {
            const src = el.dataset.emailImageSrc;
            const checksum = el.dataset.emailImageChecksum;
            if (!this.checksumCache.has(checksum)) {
                this.checksumCache.set(checksum, src);
            }
        }
    }

    setImageIdentity() {
        this.nodeidMap = new Map();
        const generateNodeId = (el) => {
            const nodeid = generateHTMLId();
            el.dataset.oeNodeid = nodeid;
            this.nodeidMap.set(nodeid, {
                sourceEl: el,
                measureEl: undefined,
            });
        };
        const ensureBase64Handling = (el) => {
            const src = getImageSrc(el)?.trimStart();
            if (
                src &&
                src.split("base64,")[1] &&
                !el.matches(".o_b64_image_to_save,.o_modified_image_to_save")
            ) {
                if (el.dataset.originalId) {
                    el.classList.add("o_modified_image_to_save");
                } else {
                    el.classList.add("o_b64_image_to_save");
                }
            }
        };
        this.forEachSvg(generateNodeId, this.editable);
        this.forEachImg((img) => {
            generateNodeId(img);
            ensureBase64Handling(img);
        }, this.editable);
        this.forEachBackgroundImg((el) => {
            generateNodeId(el);
            ensureBase64Handling(el);
        }, this.editable);
    }

    cleanupImageIdentity(editable) {
        for (const el of selectElements(editable, "[data-oe-nodeid]")) {
            delete el.dataset.oeNodeid;
        }
    }

    setupReferenceClone(editable) {
        const clone = editable.cloneNode(true);
        const setMeasureEl = (el) => (this.nodeidMap.get(el.dataset.oeNodeid).measureEl = el);
        this.forEachImg(setMeasureEl, clone);
        this.forEachBackgroundImg(setMeasureEl, clone);
        const cloneFragment = this.document.createDocumentFragment();
        cloneFragment.replaceChildren(...childNodes(clone));
        this.measureUtilsPromise = this.config.measureReference(cloneFragment);
        this.measureUtils = undefined;
    }

    /**
     * Ensure that every restricted image/background-image format (SVG/WEBP) is
     * converted to a mail-supported equivalent (PNG).
     */
    async sanitizeImages(editable) {
        this.forEachSvg((svg) => this.sanitizeSvg(svg), editable);
        this.setupReferenceClone(editable);
        this.savePendingImagesPromise = Promise.all(
            this.trigger("on_save_pending_images_handlers", editable)
        );

        const promises = [];
        promises.push(...this.forEachImg((img) => this.sanitizeImage(img), editable));
        promises.push(...this.forEachBackgroundImg((el) => this.sanitizeImage(el), editable));

        // Cleanup data-oe-nodeid from the editable and the clone to save
        this.cleanupImageIdentity(editable);
        this.cleanupImageIdentity(this.editable);

        // TODO EGGMAIL: handle promise failures, should we accept them and ignore and continue?
        // allsettled
        await Promise.all(promises);
    }

    async prepare2DCanvasForImg(img, width, height) {
        if (!img.complete) {
            await new Promise((resolve, reject) => {
                img.onload = resolve;
                img.onerror = reject;
            });
        }
        await img.decode();

        const canvas = this.document.createElement("canvas");
        canvas.height = height;
        canvas.width = width;
        const ctx = canvas.getContext("2d");
        return { canvas, ctx };
    }

    async convertImgToImageData(img, width, height) {
        const { canvas, ctx } = await this.prepare2DCanvasForImg(img, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        return canvas.toDataURL(this.config.defaultImageMimetype);
    }

    async convertBackgroundToImageData(
        src,
        renderedDimensions,
        targetDimensions,
        targetPosition,
        filterData
    ) {
        const img = new Image();
        img.src = src;
        const { canvas, ctx } = await this.prepare2DCanvasForImg(
            img,
            renderedDimensions.width,
            renderedDimensions.height
        );
        ctx.drawImage(img, 0, 0, renderedDimensions.width, renderedDimensions.height);
        if (filterData) {
            ctx.save();
            if (filterData.color) {
                this.drawColor(ctx, renderedDimensions, filterData.color);
            } else if (filterData.gradient) {
                this.drawGradient(
                    ctx,
                    targetPosition,
                    targetDimensions,
                    renderedDimensions,
                    filterData.gradient
                );
            }
            ctx.restore();
        }
        return canvas.toDataURL(this.config.defaultImageMimetype);
    }

    drawColor(ctx, renderedDimensions, color) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, renderedDimensions.width, renderedDimensions.height);
    }

    /**
     * @param {number} angle (radians)
     */
    getLinearGradientEndpoints({ width, height }, angle) {
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);

        const centerX = width / 2;
        const centerY = height / 2;

        const halfLength = Math.abs(width * dx) / 2 + Math.abs(height * dy) / 2;

        return {
            x0: centerX - dx * halfLength,
            y0: centerY - dy * halfLength,
            x1: centerX + dx * halfLength,
            y1: centerY + dy * halfLength,
        };
    }

    resolveCircleRadius(size, centerX, centerY, { width, height }) {
        const left = centerX;
        const right = width - centerX;
        const top = centerY;
        const bottom = height - centerY;

        switch (size) {
            case "closest-side":
                return Math.min(left, right, top, bottom);
            case "farthest-side":
                return Math.max(left, right, top, bottom);
            case "closest-corner":
                return Math.min(
                    Math.hypot(left, top),
                    Math.hypot(right, top),
                    Math.hypot(left, bottom),
                    Math.hypot(right, bottom)
                );
            default: // farthest-corner
                return Math.max(
                    Math.hypot(left, top),
                    Math.hypot(right, top),
                    Math.hypot(left, bottom),
                    Math.hypot(right, bottom)
                );
        }
    }

    drawGradient(ctx, targetPosition, targetDimensions, renderedDimensions, gradientData) {
        let angle, centerX, centerY;
        if (gradientData.angle !== undefined) {
            angle = (gradientData.angle * Math.PI) / 180 - Math.PI / 2;
        }
        if (gradientData.position) {
            centerX = targetPosition.x + (targetDimensions.width * gradientData.position.x) / 100;
            centerY = targetPosition.y + (targetDimensions.height * gradientData.position.y) / 100;
        }
        let gradient;
        if (gradientData.type === "linear") {
            const { x0, y0, x1, y1 } = this.getLinearGradientEndpoints(targetDimensions, angle);
            gradient = ctx.createLinearGradient(
                targetPosition.x + x0,
                targetPosition.y + y0,
                targetPosition.x + x1,
                targetPosition.y + y1
            );
        } else if (gradientData.type === "radial") {
            const radius = this.resolveCircleRadius(
                gradientData.size,
                centerX,
                centerY,
                targetDimensions
            );
            gradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
        } else if (gradientData.type === "conic") {
            gradient = ctx.createConicGradient(angle, centerX, centerY);
        }
        if (gradient) {
            for (const colorData of gradientData.colors) {
                gradient.addColorStop(
                    Math.min(1, Math.max(0, colorData.percentage / 100)),
                    colorData.hex
                );
            }
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, renderedDimensions.width, renderedDimensions.height);
        }
    }

    async convertImageDataToAttachmentSrc(imageData, imageInfo) {
        const { originalId } = imageInfo;
        const { resModel, resId } = this.getRecordInfo(this.editable);
        imageData = imageData.substring(imageData.indexOf(",") + 1);
        let newAttachmentUrls;
        try {
            newAttachmentUrls = await rpc(
                `/html_editor/modify_image/${encodeURIComponent(originalId)}`,
                {
                    res_model: resModel,
                    res_id: parseInt(resId),
                    data: imageData,
                    mimetype: this.config.defaultImageMimetype,
                    name: `email_${originalId}.png`,
                }
            );
        } catch {
            // TODO EGGMAIL: throw error? Use a placeholder?
        }
        if (!newAttachmentUrls?.original) {
            return;
        }
        return newAttachmentUrls.original;
    }

    getRecordInfo(img) {
        const getClosestSavable = (el) => {
            for (const provider of this.getResource("closest_savable_providers")) {
                const value = provider(el);
                if (value) {
                    return value;
                }
            }
        };
        const editableEl = getClosestSavable(img);
        return this.config.getRecordInfo ? this.config.getRecordInfo(editableEl) : {};
    }

    async sanitizeImage(el) {
        const noideidData = this.nodeidMap.get(el.dataset.oeNodeid);
        const { sourceEl, measureEl } = noideidData;

        await this.savePendingImagesPromise;
        this.measureUtils = await this.measureUtilsPromise;

        const src = getImageSrc(el)?.trimStart();
        if (!src) {
            return;
        }
        const data = { ...el.dataset, ...(await loadImageInfo(el)) };
        if (!data.originalId) {
            // TODO EGGMAIL: If the SVG/WEBP data image was not related to an attachment,
            // there is an issue. (retry? throw error? placeholder? create an attachment for the email?)
            return;
        }
        const mimetype = data.mimetype && data.mimetype !== "undefined" ? data.mimetype : undefined;
        const imageInfo = {
            mimetype,
            originalId: data.originalId,
        };
        if (el.matches("img")) {
            if (!mimetype || FORBIDDEN_EMAIL_MIMETYPE.has(mimetype)) {
                return this.sanitizeImgElement(src, imageInfo, el, sourceEl, measureEl);
            }
        } else {
            return this.sanitizeBackgroundImage(src, imageInfo, el, sourceEl, measureEl);
        }
    }

    computeCoverGeometry(measureEl, naturalDimensions, targetDimensions) {
        const getNormalizedValue = (name) =>
            (parseFloat(this.measureUtils.getStylePropertyValue(measureEl, name)) || 0) / 100;
        const xPos = getNormalizedValue("background-position-x");
        const yPos = getNormalizedValue("background-position-y");
        const scale = Math.max(
            targetDimensions.width / naturalDimensions.width,
            targetDimensions.height / naturalDimensions.height
        );
        const width = naturalDimensions.width * scale;
        const height = naturalDimensions.height * scale;
        return {
            targetPosition: {
                x: (width - targetDimensions.width) * xPos,
                y: (height - targetDimensions.height) * yPos,
            },
            renderedDimensions: { width, height },
        };
    }

    /**
     * renderedDimensions may not be adequate relative to naturalDimensions:
     * - too small and it will result in a big loss of image quality
     * - too high and it will result in a bigger image with interpolated pixels (not useful)
     * This function scales output dimensions between 0.5 and 2 according to that relation:
     * - 0.5 lower boundary prevents generating a too low res filter on a low res image
     * - 2 upper boundary prevents storing a big file when most of the quality is not perceptible
     */
    scaleDimensions(targetDimensions, naturalDimensions, renderedDimensions, targetPosition) {
        const scale = Math.min(
            naturalDimensions.width / renderedDimensions.width,
            naturalDimensions.height / renderedDimensions.height
        );
        let outputScale = Math.min(2, scale);
        if (scale < 1) {
            // Bias towards 1 allowing to store interpolated source image pixels
            // for a better filter quality
            outputScale = Math.max(0.5, Math.min((3 * scale) / 2, 1));
        }
        Object.assign(renderedDimensions, normalizeDimensions(renderedDimensions, outputScale));
        Object.assign(targetDimensions, normalizeDimensions(targetDimensions, outputScale));
        Object.assign(targetPosition, normalizePosition(targetPosition, outputScale));
    }

    async sanitizeBackgroundImage(src, imageInfo, el, sourceEl, measureEl) {
        const { mimetype } = imageInfo;
        // TODO EGGMAIL: does not support repeat neither on the background, neither on the gradient
        const filterEl = measureEl.firstElementChild?.matches(".o_we_bg_filter")
            ? measureEl.firstElementChild
            : undefined;
        const targetDimensions = this.getMeasuredBackgroundDimensions(measureEl);
        const naturalDimensions = await this.getImageNaturalDimensions(src);
        // For SVG background images, they don't necessarily have natural dimensions; take
        // the target dimensions instead
        naturalDimensions.width ||= targetDimensions.width;
        naturalDimensions.height ||= targetDimensions.height;
        const { renderedDimensions, targetPosition } = this.computeCoverGeometry(
            measureEl,
            naturalDimensions,
            targetDimensions
        );
        this.scaleDimensions(
            targetDimensions,
            naturalDimensions,
            renderedDimensions,
            targetPosition
        );
        let filterData = undefined;
        if (filterEl) {
            filterData = {};
            if (filterEl.matches("[style*=background-image]")) {
                filterData.gradient = extractGradientData(
                    this.measureUtils.getStylePropertyValue(filterEl, "background-image")
                );
            } else if (
                filterEl.matches("[style*=background-color]") ||
                hasTextColorClass(filterEl, "backgroundColor")
            ) {
                filterData.color = this.measureUtils.getStylePropertyValue(
                    filterEl,
                    "background-color"
                );
            }
        }
        const checksum = await computeEmailImageChecksum(
            "background",
            src,
            mimetype,
            renderedDimensions,
            targetDimensions,
            targetPosition,
            filterData
        );
        if (sourceEl.dataset.emailImageSrc && checksum === sourceEl.dataset.emailImageChecksum) {
            return;
        }
        if (this.checksumCache.has(checksum)) {
            this.setEmailImage(this.checksumCache.get(checksum), checksum, el, sourceEl);
            return;
        }
        const imageData = await this.convertBackgroundToImageData(
            src,
            renderedDimensions,
            targetDimensions,
            targetPosition,
            filterData
        );
        const newSrc = await this.convertImageDataToAttachmentSrc(imageData, imageInfo);
        if (!newSrc) {
            return; // TODO EGGMAIL: throw error?
        }
        this.setEmailImage(newSrc, checksum, el, sourceEl);
    }

    setEmailImage(src, checksum, el, sourceEl) {
        if (!this.checksumCache.has(checksum)) {
            this.checksumCache.set(checksum, src);
        }
        el.dataset.emailImageSrc = src;
        el.dataset.emailImageChecksum = checksum;
        sourceEl.dataset.emailImageSrc = src;
        sourceEl.dataset.emailImageChecksum = checksum;
    }

    convertSvgToImg(svg) {
        const svgString = new XMLSerializer().serializeToString(svg);
        const bytes = new TextEncoder().encode(svgString);
        const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
        const base64 = btoa(binary);
        const src = `data:image/svg+xml;base64,${base64}`;
        const img = this.document.createElement("IMG");
        for (const name of svg.getAttributeNames()) {
            if (SVG_EXCLUSIVE_ATTRIBUTES.has(name)) {
                continue;
            }
            img.setAttribute(name, svg.getAttribute(name));
        }
        img.classList.add("o_b64_image_to_save");
        img.src = src;
        return img;
    }

    /**
     * Convert a `<svg>` to `<img>` with a b64 src, in the editor as well, to
     * properly manage the related attachment.
     */
    async sanitizeSvg(el) {
        const noideidData = this.nodeidMap.get(el.dataset.oeNodeid);
        const { sourceEl } = noideidData;
        const img = this.convertSvgToImg(el);
        el.after(img);
        el.remove();
        const sourceImg = img.cloneNode(true);
        sourceEl.after(sourceImg);
        sourceEl.remove();
        noideidData.sourceEl = sourceImg;
    }

    async sanitizeImgElement(src, imageInfo, el, sourceEl, measureEl) {
        const { mimetype } = imageInfo;
        const dimensions = await this.getImageNaturalDimensions(el.src);
        if (!dimensions.width || !dimensions.height) {
            // For SVG images, they don't necessarily have natural dimensions; take
            // the measured dimensions instead
            const { width, height } = this.getMeasuredImageDimensions(measureEl);
            dimensions.width = width;
            dimensions.height = height;
        }
        const checksum = await computeEmailImageChecksum("IMG", src, mimetype, dimensions);
        if (sourceEl.dataset.emailImageSrc && checksum === sourceEl.dataset.emailImageChecksum) {
            return;
        }
        if (this.checksumCache.has(checksum)) {
            this.setEmailImage(this.checksumCache.get(checksum), checksum, el, sourceEl);
            return;
        }
        const imageData = await this.convertImgToImageData(el, dimensions.width, dimensions.height);
        const newSrc = await this.convertImageDataToAttachmentSrc(imageData, imageInfo);
        if (!newSrc) {
            return; // TODO EGGMAIL: throw error?
        }
        this.setEmailImage(newSrc, checksum, el, sourceEl);
    }

    forEachSvg(callback, editable) {
        const promises = [];
        for (const svg of editable.querySelectorAll("svg")) {
            promises.push(callback(svg));
        }
        return promises;
    }

    forEachImg(callback, editable) {
        const promises = [];
        for (const img of editable.querySelectorAll("img")) {
            promises.push(callback(img));
        }
        return promises;
    }

    forEachBackgroundImg(callback, editable) {
        const promises = [];
        for (const el of editable.querySelectorAll(`[style*="background-image"]`)) {
            promises.push(callback(el));
        }
        return promises;
    }

    async getImageNaturalDimensions(src) {
        return loadImage(src).then((i) => ({
            width: i.naturalWidth,
            height: i.naturalHeight,
        }));
    }

    getMeasuredBackgroundDimensions(measureEl) {
        return this.measureUtils.getBoundingClientRect(measureEl);
    }

    getMeasuredImageDimensions(measureEl) {
        const { width, height } = this.measureUtils.getBoundingClientRect(measureEl);
        const style = this.measureUtils.getComputedStyle(measureEl);
        const getValue = (name) => parseCssValue(style.getPropertyValue(name)).number ?? 0;
        const horizontalValues = [
            "padding-left",
            "padding-right",
            "border-left-width",
            "border-right-width",
        ];
        const verticalValues = [
            "padding-top",
            "padding-bottom",
            "border-top-width",
            "border-bottom-width",
        ];
        const reduceSum = (accumulator, name) => accumulator + getValue(name);
        const horizontalExtras = horizontalValues.reduce(reduceSum, 0);
        const verticalExtras = verticalValues.reduce(reduceSum, 0);
        return {
            width: width - horizontalExtras,
            height: height - verticalExtras,
        };
    }
}

registry.category("mail-core-plugins").add(EmailImageFormatPlugin.id, EmailImageFormatPlugin);
