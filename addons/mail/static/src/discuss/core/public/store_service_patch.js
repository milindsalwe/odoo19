import { Store } from "@mail/core/common/store_service";

import { patch } from "@web/core/utils/patch";

/** @type {import("models").Store} */
const storeServicePatch = {
    setup() {
        super.setup();
        /** @type {string|undefined} */
        this.companyName = undefined;
        /** @type {boolean|undefined} */
        this.inPublicPage = undefined;
        /** @type {boolean|undefined} */
        this.isChannelTokenSecret = undefined;
        /** @type {boolean|undefined} */
        this.is_welcome_page_displayed = undefined;
    },
};

patch(Store.prototype, storeServicePatch);
