import { messageActionsRegistry } from "@mail/core/common/message_actions";

import { patch } from "@web/core/utils/patch";

patch(messageActionsRegistry.get("pin"), {
    condition({ channel }) {
        if (channel?.channel_type === "livechat") {
            return (
                super.condition(...arguments) &&
                channel.self_member_id?.livechat_member_type !== "visitor"
            );
        }
        return super.condition(...arguments);
    },
});

patch(messageActionsRegistry.get("unpin"), {
    condition({ channel }) {
        if (channel?.channel_type === "livechat") {
            return (
                super.condition(...arguments) &&
                channel.self_member_id?.livechat_member_type !== "visitor"
            );
        }
        return super.condition(...arguments);
    },
});
