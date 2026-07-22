import { Component, onWillDestroy, props, t } from "@odoo/owl";
import {
    getAllActionsAndOperations,
    useBuilderComponent,
    useClickableBuilderComponent,
    useDependencyDefinition,
    useDomState,
    useActionInfo,
} from "../utils";
import { BuilderComponent } from "./builder_component";
import { _t } from "@web/core/l10n/translation";
import { useChildRef } from "@web/core/utils/hooks";
import { SelectMenu } from "@web/core/select_menu/select_menu";

export class BuilderSearchSelect extends Component {
    static template = "html_builder.BuilderSearchSelect";
    props = props({
        // basicContainerBuilderComponentProps (converted inline)
        id: t.string().optional(),
        applyTo: t.string().optional(),
        preview: t.boolean().optional(),
        inheritedActions: t.array(t.string()).optional(),

        action: t.string().optional(),
        actionParam: t.any().optional(),
        actionValue: t
            .or([
                t.boolean(),
                t.string(),
                t.number(),
                t.literal(null),
                t.array(t.or([t.boolean(), t.string(), t.number()])),
            ])
            .optional(),

        // Shorthand actions.
        classAction: t.any().optional(),
        attributeAction: t.any().optional(),
        dataAttributeAction: t.any().optional(),
        styleAction: t.any().optional(),

        choices: t
            .array(
                t.object({
                    value: t.any().optional(),
                    label: t.string(),
                })
            )
            .optional([]),
        groups: t
            .array(
                t.object({
                    label: t.string().optional(),
                    choices: t.array(
                        t.object({
                            value: t.any().optional(),
                            label: t.string(),
                        })
                    ),
                    section: t.string().optional(),
                })
            )
            .optional([]),
        defaultMessage: t.string().optional(_t("Select an option...")),
    });
    static components = { BuilderComponent, SelectMenu };

    setup() {
        useBuilderComponent();

        this.index = 0;
        this.choices = this.setChoicesDefaultValues(this.props.choices);
        this.groups = this.props.groups.map((group) => ({
            ...group,
            choices: this.setChoicesDefaultValues(group.choices),
        }));

        this.menuRef = useChildRef();
        this.getAction = this.env.editor.shared.builderActions.getAction;
        this.info = useActionInfo();
        this.info.action = this.info.actionId;
        delete this.info.actionId;
        // Choices are built so that each item can act as a builder component
        // and manage its own actions and operations.
        // TODO: Improve this implementation. Currently, items inherit the
        // select's env/props so they can use component-based hooks
        // (e.g. `getAllActionsAndOperations`). A better approach would be to
        // decouple these hooks from the current component context and have
        // them accept an options object instead.
        this.selectedChoices = [
            ...this.choices,
            ...this.groups.flatMap((g) => g.choices || []),
        ].map((choice) => {
            // Action props set on the select are applied to all items
            // and override any corresponding action props defined on
            // the items themselves.
            choice.props = {
                ...choice.props,
                ...Object.fromEntries(Object.entries(this.info).filter(([, value]) => value)),
            };
            choice.env = this.env;
            return {
                ...choice,
                ...useClickableBuilderComponent(choice),
            };
        });

        this.currentlySelected = this.getSelectedValue();

        // Handle dependencies for select items.
        [...this.selectedChoices]
            .filter((opt) => opt.id)
            .map((opt) => {
                useDependencyDefinition(opt.id, {
                    isActive: () => opt.value === this.currentlySelected,
                });
            });

        this.domState = useDomState((el) => ({
            selected: this.currentlySelected || this.getSelectedValue(),
        }));
        onWillDestroy(() => this.removeListeners?.());
    }
    setChoicesDefaultValues(choices) {
        return choices.map((choice) => ({
            ...choice,
            value: choice.value || `${this.index++}`,
        }));
    }
    getSelection(value) {
        return this.selectedChoices.find((choice) => choice.value === value);
    }
    getSelectedValue() {
        const { getAllActions } = getAllActionsAndOperations(this);

        const getValue = (el) => {
            const { actionId, actionParam } = getAllActions().find(
                ({ actionId }) => this.getAction(actionId).getValue
            );
            const actionValue = this.getAction(actionId).getValue({
                editingElement: el,
                params: actionParam,
            });
            return this.selectedChoices.find((choice) =>
                choice
                    .getActions()
                    .map((action) => action.actionValue)
                    .includes(actionValue)
            )?.value;
        };

        return getAllActions().length
            ? getValue(this.env.getEditingElement())
            : this.selectedChoices
                  .filter((choice) => choice.isApplied())
                  .sort((a, b) => b.priority - a.priority)[0]?.value;
    }
    select(newSelected) {
        this.getSelection(this.currentlySelected)?.clean();
        this.currentlySelected = newSelected;
        this.getSelection(newSelected).operation.commit();
    }
    preview(newSelected) {
        if (this.previewing !== newSelected) {
            this.previewing = newSelected;
            this.getSelection(this.currentlySelected)?.clean();
            this.getSelection(newSelected).operation.preview();
        }
    }
    revert() {
        this.getSelection(this.previewing)?.operation.revert();
        this.previewing = undefined;
    }
    onOpened() {
        const menuEl = this.menuRef.el;
        if (menuEl) {
            this.removeListeners?.();
            const onNavigatedAway = this.onNavigatedAway.bind(this);
            const onNavigatedBack = this.onNavigatedBack.bind(this);
            menuEl.addEventListener("pointerleave", onNavigatedAway);
            menuEl.addEventListener("pointerenter", onNavigatedBack);
            this.removeListeners = () => {
                delete this.removeListeners;
                menuEl.removeEventListener("pointerleave", onNavigatedAway);
                menuEl.removeEventListener("pointerenter", onNavigatedBack);
            };
        }
    }
    onClosed() {
        this.removeListeners?.();
        this.onNavigatedAway();
    }
    onNavigated(choice) {
        choice ? this.preview(choice.value) : this.revert();
        this.lastPreviewed = undefined;
    }
    onNavigatedAway() {
        if (this.previewing) {
            this.lastPreviewed = this.previewing;
            this.revert();
        }
    }
    onNavigatedBack() {
        if (this.lastPreviewed) {
            this.preview(this.lastPreviewed);
        }
    }
}
