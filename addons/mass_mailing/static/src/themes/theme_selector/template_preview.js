import { Component, onMounted, onPatched, onWillStart, signal } from "@odoo/owl";
import { localization } from "@web/core/l10n/localization";
import { renderToFragment } from "@web/core/utils/render";

export class TemplatePreview extends Component {
    static template = "mass_mailing.TemplatePreview";
    static props = {
        template: Object,
        styleSheetsPromise: Promise,
    };

    shadowRootRef = signal(null);

    setup() {
        this.isRTL = localization.direction === "rtl";
        this.styleSheets = [];
        this.root = undefined;
        onWillStart(async () => {
            this.styleSheets = await this.props.styleSheetsPromise;
        });
        let template;
        onMounted(() => {
            this.setupBackgroundColor();
            this.setupShadowRoot();
            template = this.props.template;
        });
        onPatched(() => {
            this.setupBackgroundColor();
            if (this.props.template !== template) {
                template = this.props.template;
                this.root.replaceChildren(this.renderBodyContent());
            }
        });
    }

    /**
     * Set the background color of the preview to be
     * the same as the mailing's background color.
     */
    setupBackgroundColor() {
        const parser = new DOMParser();
        const doc = parser.parseFromString(this.props.template.bodyArch, "text/html");
        const mailingBgColor = doc.querySelector(".o_layout").style.backgroundColor;
        this.shadowRootRef().style.backgroundColor = mailingBgColor;
    }

    setupShadowRoot() {
        this.root = this.shadowRootRef().attachShadow({ mode: "open" });
        this.root.adoptedStyleSheets = [...this.root.adoptedStyleSheets, ...this.styleSheets];
        this.root.replaceChildren(this.renderBodyContent());
    }

    renderBodyContent() {
        return renderToFragment("mass_mailing.TemplatePreviewBody", {
            ...this.props.template,
            isRTL: this.isRTL,
        });
    }
}
