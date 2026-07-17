import { Plugin } from "@html_editor/plugin";
import { registry } from "@web/core/registry";
import { StyleAction } from "@html_builder/core/core_builder_action_plugin";
import { BuilderAction } from "@html_builder/core/builder_action";

export class PortalOptionPlugin extends Plugin {
    static id = "portalOption";
    static dependencies = ["customizeWebsite"];
    static shared = ["getPortalCards", "loadPortalCards", "updatePortalCards"];
    /** @type {import("plugins").WebsiteResources} */
    resources = {
        builder_actions: {
            SetStylePortalCardAction,
            SetPortalCardGapAction,
            UpdatePortalCardListAction,
        },
        anchor_excluded_selectors: ".o_portal_index_card",
        immutable_link_selectors: [".o_portal_index_card > *"],
        on_will_save_handlers: this.savePortalOptions.bind(this),
        pending_history_commit_data_processors: (data) => {
            if (this.historyStash.length) {
                data.portalOption = [...this.historyStash];
                this.historyStash = [];
            }
            return data;
        },
        on_apply_history_commit_handlers: (commit) => {
            for (const { entries } of commit.data.portalOption || []) {
                this.portalCards = entries;
                this.hasPendingChanges = true;
                this.applyPortalCardsToDOM(entries);
            }
        },
        on_revert_history_commit_handlers: (commit) => {
            for (const { oldEntries, hadPendingChanges } of commit.data.portalOption || []) {
                this.portalCards = oldEntries;
                this.hasPendingChanges = hadPendingChanges;
                this.applyPortalCardsToDOM(oldEntries);
            }
        },
        on_will_invalidate_pending_changes_handlers: () => {
            for (const { oldEntries, hadPendingChanges } of this.historyStash) {
                this.portalCards = oldEntries;
                this.hasPendingChanges = hadPendingChanges;
                this.applyPortalCardsToDOM(oldEntries);
            }
            this.historyStash = [];
        },
        on_savepoint_restored_handlers: (savePoint) => {
            for (const { entries } of savePoint.data.portalOption || []) {
                this.portalCards = entries;
                this.hasPendingChanges = true;
                this.applyPortalCardsToDOM(entries);
            }
        },
        has_history_commit_changes_predicates: (commit) => {
            if (commit.data.portalOption?.length) {
                return true;
            }
        },
    };

    setup() {
        this.historyStash = [];
    }

    getPortalCards() {
        return this.portalCards;
    }

    async loadPortalCards() {
        if (!this.portalCards) {
            const entries = await this.services.orm.searchRead(
                "portal.entry",
                [["category", "!=", "alert"]],
                ["name", "id", "sequence", "show_in_portal"]
            );
            this.portalCards = entries.filter((entry) => {
                const cardEl = this.document.querySelector(
                    `.o_portal_index_card[data-id='${entry.id}']`
                );
                // Cards still hidden by business logic, such as unavailable
                // payment methods, are omitted from the option.
                return (
                    cardEl &&
                    (cardEl.dataset.hiddenByBusinessRule !== "1" ||
                        !cardEl.classList.contains("d-none"))
                );
            });
        }
        return this.portalCards;
    }

    async updatePortalCards(entries) {
        const previousEntries = this.portalCards;
        const hadPendingChanges = this.hasPendingChanges;
        this.portalCards = entries;
        this.hasPendingChanges = true;
        this.applyPortalCardsToDOM(entries);
        this.historyStash.push({ entries, oldEntries: previousEntries, hadPendingChanges });
    }

    applyPortalCardsToDOM(entries) {
        const portalCardsEl = this.document.querySelector(".o_portal_cards");
        if (!portalCardsEl) {
            return;
        }
        for (const entry of entries) {
            const cardEl = portalCardsEl.querySelector(
                `.o_portal_index_card[data-id='${entry.id}']`
            );
            if (!cardEl) {
                continue;
            }
            cardEl.dataset.showInPortal = entry.show_in_portal;
            // Use the static template attribute rather than the current d-none class,
            // which is stale on undo/redo replay.
            const hiddenByBusinessRule = cardEl.dataset.hiddenByBusinessRule === "1";
            cardEl.classList.toggle("d-none", !entry.show_in_portal || hiddenByBusinessRule);
            portalCardsEl.append(cardEl);
        }
    }

    async savePortalOptions() {
        if (this.hasPendingChanges) {
            const entries = this.portalCards;
            await this.services.orm.webSaveMulti(
                "portal.entry",
                entries.map((entry) => entry.id),
                entries.map((entry, index) => ({
                    sequence: (index + 1) * 10,
                    show_in_portal: entry.show_in_portal,
                })),
                { specification: {} }
            );
        }
        const portalCardGap =
            this.document.documentElement.style.getPropertyValue("--portal-card-gap");
        if (portalCardGap) {
            await this.dependencies.customizeWebsite.customizeWebsiteVariables(
                { "portal-card-gap": portalCardGap },
                "null",
                false,
                false
            );
        }
    }
}

export class SetPortalCardGapAction extends BuilderAction {
    static id = "setPortalCardGap";
    static dependencies = ["customizeWebsite"];
    resources = {
        pending_history_commit_data_processors: (data) => {
            if (this.historyStash.length) {
                data.setPortalCardGap = [...this.historyStash];
                this.historyStash = [];
            }
            return data;
        },
        on_apply_history_commit_handlers: (commit) => {
            commit.data.setPortalCardGap?.forEach(({ value }) => this.setGap(value));
        },
        on_revert_history_commit_handlers: (commit) => {
            commit.data.setPortalCardGap?.forEach(({ oldValue }) => this.setGap(oldValue));
        },
        has_history_commit_changes_predicates: (commit) => {
            if (commit.data.setPortalCardGap?.length) {
                return true;
            }
        },
    };

    setup() {
        this.historyStash = [];
    }

    getValue() {
        return (
            this.document.documentElement.style.getPropertyValue("--portal-card-gap") ||
            this.dependencies.customizeWebsite.getWebsiteVariableValue("portal-card-gap")
        );
    }

    apply({ isPreviewing, value }) {
        const previousValue = this.getValue();
        this.setGap(value);
        if (!isPreviewing) {
            this.historyStash.push({ value, oldValue: previousValue });
        }
    }

    setGap(value) {
        this.document.documentElement.style.setProperty("--portal-card-gap", value);
    }
}

export class SetStylePortalCardAction extends StyleAction {
    static id = "setStylePortalCard";
    static dependencies = ["customizeWebsite", "color"];

    setup() {
        this.preview = false;
        this.dependencies.customizeWebsite.withCustomHistory(this);
    }
    /**
     * Applies the specified style to portal cards.
     *
     * @param {Object} params - Contains mainParam with the CSS property name
     * @param {string} value - The value to apply for the style property
     *
     */
    async apply({ params, value }) {
        const styleName = params.mainParam;
        const variableMap = {
            "border-style": "portal-card-border-style",
            "border-radius": "portal-card-border-radius",
            "border-width": "portal-card-border-width",
            "border-color": "portal-card-border-color",
        };

        if (styleName in variableMap) {
            if (styleName === "border-color") {
                return this.dependencies.customizeWebsite.customizeWebsiteColors({
                    [variableMap[styleName]]: value,
                });
            }
            return this.dependencies.customizeWebsite.customizeWebsiteVariables({
                [variableMap[styleName]]: value,
            });
        }
    }
}

export class UpdatePortalCardListAction extends BuilderAction {
    static id = "updatePortalCardList";
    static dependencies = ["portalOption"];

    setup() {
        this.preview = false;
    }
    async prepare() {
        await this.dependencies.portalOption.loadPortalCards();
    }
    apply({ editingElement, value }) {
        return this.dependencies.portalOption.updatePortalCards(JSON.parse(value), editingElement);
    }
    getValue() {
        return JSON.stringify(this.dependencies.portalOption.getPortalCards());
    }
}

registry.category("website-plugins").add(PortalOptionPlugin.id, PortalOptionPlugin);
