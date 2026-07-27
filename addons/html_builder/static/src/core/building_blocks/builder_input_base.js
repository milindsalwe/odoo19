import { Component, proxy, signal, t, useEffect } from "@odoo/owl";
import { useActionInfo } from "../utils";

// Props given to the builder input components that are then passed to the
// BuilderInputBase.
export const textInputBasePassthroughProps = {
    placeholder: t.string().optional(),
    title: t.string().optional(),
    style: t.string().optional(),
    tooltip: t.string().optional(),
    classes: t.string().optional(),
    inputClasses: t.string().optional(),
    prefix: t.string().optional(),
    prefixIcon: t.string().optional(),
    selectTextOnFocus: t.boolean().optional(),

    commit: t.function().optional(),
    preview: t.or([t.function(), t.boolean()]).optional(),
    onFocus: t.function().optional(),
    onInput: t.function().optional(),
    onChange: t.function().optional(),
    onKeydown: t.function().optional(),
    onBeforeInput: t.function().optional(),
    value: t.or([t.string(), t.literal(null)]).optional(),

    inputRef: t.signal(t.ref(HTMLInputElement)).optional(),
    slots: t.object().optional(),
};

/**
 * @abstract
 */
export class BuilderInputBase extends Component {
    setup() {
        this.isEditing = false;
        this.info = useActionInfo(this.props);
        this.inputRef = this.props.inputRef || signal.ref(HTMLInputElement);
        this.state = proxy({ value: this.props.value });
        useEffect(() => {
            const value = this.props.value;
            this.state.value = this.isEditing ? this.inputRef().value : value;
        });
    }

    onChange(ev) {
        this.isEditing = false;
        if (this.props.commit) {
            const normalizedDisplayValue = this.props.commit(ev.target.value);
            ev.target.value = normalizedDisplayValue;
            this.state.value = normalizedDisplayValue;
        }
        this.props.onChange?.(ev);
    }

    onInput(ev) {
        this.isEditing = true;
        this.state.value = ev.target.value;
        if (typeof this.props.preview === "function") {
            this.props.preview(ev.target.value);
        }
        this.props.onInput?.(ev);
    }

    onFocus(ev) {
        if (this.props.selectTextOnFocus) {
            this.inputRef().select();
        }
        this.props.onFocus?.(ev);
    }

    onKeydown(ev) {
        this.props.onKeydown?.(ev);
    }

    onBeforeInput(ev) {
        this.props.onBeforeInput?.(ev);
    }
}
