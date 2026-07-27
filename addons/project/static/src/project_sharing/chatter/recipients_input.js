import { RecipientsInput } from "@mail/core/web/recipients_input";
import { _t } from "@web/core/l10n/translation";
import { highlightText, odoomark } from "@web/core/utils/html";

export class ProjectSharingRecipientsInput extends RecipientsInput {
    static template = "project.ProjectSharingRecipientsInput";

    /**
     * @override
     */
    getAutoCompleteSources() {
        return [
            {
                placeholder: _t("Loading..."),
                options: async (term) => {
                    const rows = await this.fetchRecipientSuggestions(term);
                    return rows.map((row) => this.makeRecipientOption(term, row));
                },
            },
        ];
    }

    getSelectedPartnerIds() {
        return new Set(
            this.getAllMailThreadRecipients()
                .map((recipient) => recipient.partner_id)
                .filter(Boolean)
        );
    }

    async fetchRecipientSuggestions(term) {
        const selectedIds = this.getSelectedPartnerIds();
        const data = await this.orm.call(
            this.props.thread.model,
            "get_recipient_suggestions",
            [this.props.thread.id],
            { search: term || "" }
        );
        this.store.insert(data);
        return (data["res.partner"] || []).filter((row) => !selectedIds.has(row.id));
    }

    makeRecipientOption(term, row) {
        const label = this.formatSuggestionLabel(row);
        return {
            label: label
                ? highlightText(term, odoomark(label), "fw-bolder text-primary")
                : _t("Unnamed"),
            onSelect: () =>
                this.insertAdditionalRecipient({
                    email: row.email,
                    name: row.name,
                    partner_id: row.id,
                }
            ),
        };
    }

    formatSuggestionLabel({ name, parent_name, email }) {
        let label = parent_name ? `${parent_name} \t --${name || ""}--` : name || "";
        if (email) {
            label = `${label} \t --${email}--`;
        }
        return label;
    }
}
