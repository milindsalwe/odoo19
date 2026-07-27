import { patch } from "@web/core/utils/patch";
import { MoOverviewLine } from "@mrp/components/mo_overview_line/mrp_mo_overview_line";

patch(MoOverviewLine.props.data.shape, {
    subcontract_free_qty: { type: [Number, Boolean], optional: true },
    subcontract_qty_on_hand: { type: [Number, Boolean], optional: true },
});
