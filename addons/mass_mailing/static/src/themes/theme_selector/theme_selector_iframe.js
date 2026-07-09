import { ThemeSelector } from "./theme_selector";
import {
    Component,
    markup,
    onMounted,
    onWillUnmount,
    onWillUpdateProps,
    status,
    proxy,
    signal,
    useApp,
    useScope,
} from "@odoo/owl";
import { useService } from "@web/core/utils/hooks";
import { renderToFragment } from "@web/core/utils/render";
import { localization } from "@web/core/l10n/localization";
import { isBrowserSafari } from "@web/core/browser/feature_detection";
import { loadIframe, loadIframeBundles } from "@mail/convert_inline/iframe_utils";
import { getStyleSheets } from "../../util/assets_utils";
import { _t } from "@web/core/l10n/translation";

const THEME_SELECTOR_SELECTOR = ".o_mail_theme_selector";

export class ThemeSelectorIframe extends Component {
    static template = "mass_mailing.ThemeSelectorIframe";
    static props = {
        config: Object,
    };

    app = useApp();

    iframeRef = signal(null);

    setup() {
        this.themeService = useService("mass_mailing.themes");
        this.orm = useService("orm");
        this.state = proxy({
            show: false,
        });
        this.themeSelectorProps = {
            templateThemes: proxy({
                promise: undefined,
            }),
        };
        this.scope = useScope();
        onMounted(() => {
            const iframePromise = this.setupIframe();
            this.addBanner(iframePromise);
        });
        onWillUnmount(() => {
            if (this.themeSelectorRoot) {
                this.themeSelectorRoot.destroy();
            }
        });
        onWillUpdateProps((newProps) => {
            if (newProps.config.mailingModelId !== this.props.config.mailingModelId) {
                this.themeSelectorProps.templateThemes.promise = this.fetchTemplateThemes(newProps);
            }
        });
    }

    get isBrowserSafari() {
        return isBrowserSafari();
    }

    getTemplatesDomain(props) {
        return props.config.filterTemplates
            ? [["mailing_model_id", "=", props.config.mailingModelId]]
            : [];
    }

    getThemeSelectorProps() {
        Object.assign(this.themeSelectorProps, {
            config: this.props.config,
            styleSheetsPromise: getStyleSheets(this.scope, this.iframeRef()),
            themesPromise: this.themeService.load(),
            iframeRef: this.iframeRef,
        });
        this.themeSelectorProps.templateThemes.promise = this.fetchTemplateThemes(this.props);
        return this.themeSelectorProps;
    }

    async fetchTemplateThemes(props) {
        const templates = await this.orm.call("mailing.mailing", "action_fetch_templates", [
            this.getTemplatesDomain(props),
        ]);
        return templates.map((template) => ({
            bodyArch: markup(template.body_arch),
            id: template.id,
            modelId: template.mailing_model_id[0],
            modelName: template.mailing_model_id[1],
            name: `template_${template.id}`,
            nowrap: true,
            subject: template.subject,
            userId: template.user_id[0],
            userName: template.user_id[1],
            active: template.active,
        }));
    }

    renderHeadContent() {
        return renderToFragment("mass_mailing.IframeHead", this);
    }

    async addBanner(iframePromise) {
        await iframePromise;
        this.iframeRef()
            .contentDocument.querySelector(THEME_SELECTOR_SELECTOR)
            .prepend(this.getBanner());
    }

    getBanner() {
        const bannerDiv = document.createElement("div");
        bannerDiv.textContent = _t(
            "Use the Save as Template under the ⚙️ button to save your mailings to your Template Library."
        );
        bannerDiv.classList.add("o_banner", "p-3", "pt-1", "pb-1", "d-inline-block");
        bannerDiv.style.setProperty("fontWeight", 400);
        bannerDiv.style.setProperty("color", "#FFFFFF", "important");
        return bannerDiv;
    }

    async setupIframe() {
        let loadingError;
        try {
            await loadIframe(this.iframeRef(), async (iframe) => {
                iframe.contentDocument.head.appendChild(this.renderHeadContent());
                iframe.contentDocument.body.style.setProperty("direction", localization.direction);
                this.themeSelectorRoot = this.app.createRoot(ThemeSelector, {
                    env: this.env,
                    props: this.getThemeSelectorProps(),
                });
                return Promise.all([
                    this.loadIframeAssets(),
                    this.themeSelectorRoot.mount(this.iframeRef().contentDocument.body),
                ]);
            });
        } catch (error) {
            loadingError = error;
        }
        if (status(this) === "destroyed") {
            return;
        } else if (loadingError) {
            throw loadingError;
        }
        this.state.show = true;
    }

    loadIframeAssets() {
        return loadIframeBundles(this.iframeRef(), ["mass_mailing.assets_iframe_theme_selector"]);
    }
}
