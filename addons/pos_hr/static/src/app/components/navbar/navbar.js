import { patch } from "@web/core/utils/patch";

patch(Navbar.prototype, {
    get showBackend() {
        const cashier = this.pos.getCashierUserId();
        return !this.pos.config.module_pos_hr || (cashier && cashier.id === this.pos.user?.id);
    },
});
