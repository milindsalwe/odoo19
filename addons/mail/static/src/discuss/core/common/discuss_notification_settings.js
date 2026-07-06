import { Component } from "@odoo/owl";
import { useService } from "@web/core/utils/hooks";

export class DiscussNotificationSettings extends Component {
    static template = "mail.DiscussNotificationSettings";

    setup() {
        this.store = useService("mail.store");
    }

    onChangeMessageSound() {
        this.store.settings.messageSound = !this.store.settings.messageSound;
    }

    selectNotification(label) {
        if (label === this.store.settings.channel_notifications) {
            return;
        }
        this.store.settings.setCustomNotifications(label);
    }

    get hasNotificationSelection() {
        return this.store.settings.NOTIFICATIONS.some(
            (n) => n.label === this.store.settings.channel_notifications
        );
    }

    getTabIndex(notif) {
        const isSelected = notif.label === this.store.settings.channel_notifications;
        const isFirst = this.store.settings.NOTIFICATIONS[0] === notif;
        if (isSelected) {
            return 0;
        }
        if (!this.hasNotificationSelection && isFirst) {
            return 0;
        }
        return -1;
    }

    onKeydownNotification(ev, label) {
        switch (ev.key) {
            case "Enter":
            case " ":
                ev.preventDefault();
                this.selectNotification(label);
                break;

            case "ArrowDown":
                ev.preventDefault();
                this.moveFocus(ev.currentTarget, 1);
                break;

            case "ArrowUp":
                ev.preventDefault();
                this.moveFocus(ev.currentTarget, -1);
                break;

            case "ArrowLeft":
            case "ArrowRight":
                ev.preventDefault();
                break;
        }
    }

    moveFocus(currentEl, direction) {
        const group = currentEl.closest(".o-mail-notification-radio-group");
        const items = [...group.querySelectorAll(".o-mail-notification-radio-item")];
        const currentIndex = items.indexOf(currentEl);
        const nextIndex = (currentIndex + direction + items.length) % items.length;

        items[currentIndex].tabIndex = -1;
        items[nextIndex].tabIndex = 0;
        items[nextIndex].focus();
    }
}
