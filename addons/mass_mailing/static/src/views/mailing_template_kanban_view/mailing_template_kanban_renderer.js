import { useSubEnv } from "@web/owl2/utils";
import { getStyleSheets } from "../../util/assets_utils";
import { KanbanRenderer } from "@web/views/kanban/kanban_renderer";
import { onMounted, onPatched, useScope } from "@odoo/owl";
import { MailingTemplateKanbanRecord } from "./mailing_template_kanban_record";

const CARD_MIN_WIDTH = "290";
const CARD_MAX_WIDTH = "330";
const TITLE_MAX_WIDTH = "250";

export class MailingTemplateKanbanRenderer extends KanbanRenderer {
    static components = {
        ...KanbanRenderer.components,
        KanbanRecord: MailingTemplateKanbanRecord,
    };
    setup() {
        const { promise, resolve, reject } = Promise.withResolvers();
        const scope = useScope();
        useSubEnv({
            styleSheetsPromise: promise,
        });
        onMounted(() => {
            const iframe = this.rootRef().ownerDocument.defaultView.frameElement;
            getStyleSheets(scope, iframe).then(
                (result) => resolve(result),
                (reason) => reject(reason)
            );
            // Hide the scroll bar of the document. Only keep the one of the iframe
            document.body.querySelector(".o_content").style.overflow = "hidden";
            this.setupCardsStyle(iframe);
        });
        onPatched(() => {
            const iframe = this.rootRef().ownerDocument.defaultView.frameElement;
            this.setupCardsStyle(iframe);
        });
        super.setup();
    }

    setupCardsStyle(iframe) {
        const cards = iframe.contentDocument.querySelectorAll(
            ".o_kanban_renderer > .o_card_record"
        );
        cards.forEach((card) => {
            card.style.setProperty("max-width", `${CARD_MAX_WIDTH}px`, "important");
            card.style.setProperty("flex", `0 0 ${CARD_MIN_WIDTH}px`, "important");
            const title = card.querySelector(".o_kanban_title");
            title.style.setProperty("max-width", `${TITLE_MAX_WIDTH}px`, "important");
        });
    }
}
