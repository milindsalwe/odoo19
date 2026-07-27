import { Component, computed, onPatched, onWillUnmount, props, signal, types } from "@odoo/owl";
import { _t } from "@web/core/l10n/translation";
import { useService } from "@web/core/utils/hooks";
import { DropdownState } from "@web/core/dropdown/dropdown_hooks";
import { Follower } from "@mail/core/web/follower";
import { FollowerSubtypeDialog } from "@mail/core/web/follower_subtype_dialog";
import { SearchInput } from "@mail/core/common/search_input";
import { useOnBottomScrolled, useSearch } from "@mail/utils/common/hooks";

const DEFAULT_SEARCH_THRESHOLD = 20;
let nextId = 0;

export class FollowerList extends Component {
    static template = "mail.FollowerList";
    static components = { Follower, SearchInput };

    isLoadingMoreFollowers = false;
    rootRef = signal.ref();
    scrollContainerRef = computed(() => this.rootRef()?.closest(".o-mail-Followers-dropdown"));
    scrollTop = null;

    setup() {
        super.setup();
        this.action = useService("action");
        this.store = useService("mail.store");
        this.props = props({
            dropdown: types.instanceOf(DropdownState),
            onAddFollowers: types.function([]).optional(),
            onFollowerChanged: types.function([]).optional(),
            thread: types.instanceOf(this.store["mail.thread"].Class),
        });
        this.followerListView = this.store.FollowerListView.insert({
            id: ++nextId,
            thread: this.props.thread,
        });
        this.search = useSearch({
            fetch: async (term) => {
                await this.followerListView.loadFollowers({ reset: true, searchTerm: term });
                return term ? this.followerListView.followers.length > 0 : undefined;
            },
            isActive: () => true,
        });
        useOnBottomScrolled(this.scrollContainerRef, () => this.onLoadMoreFollowers());
        onWillUnmount(() => this.followerListView.delete());
        onPatched(() => {
            if (this.scrollTop === null) {
                return;
            }
            const scrollTop = this.scrollTop;
            this.scrollTop = null;
            queueMicrotask(() => {
                const scrollContainer = this.scrollContainerRef();
                if (scrollContainer) {
                    scrollContainer.scrollTop = scrollTop;
                }
            });
        });
    }

    get canSearchFollowers() {
        const otherFollowersCount = this.props.thread.selfFollower
            ? this.props.thread.followersCount - 1
            : this.props.thread.followersCount;
        return otherFollowersCount > DEFAULT_SEARCH_THRESHOLD;
    }

    async onLoadMoreFollowers() {
        if (this.followerListView.isFullyLoaded || this.isLoadingMoreFollowers) {
            return;
        }
        this.isLoadingMoreFollowers = true;
        this.scrollTop = this.scrollContainerRef()?.scrollTop ?? null;
        try {
            await this.followerListView.loadFollowers({ searchTerm: this.search.searchTerm });
        } finally {
            this.isLoadingMoreFollowers = false;
        }
    }

    onFollowerChanged(thread, { removed = false } = {}) {
        if (removed) {
            this.followerListView.followersCount = Math.max(
                this.followerListView.followers.length,
                this.followerListView.followersCount - 1
            );
        }
        this.props.onFollowerChanged?.(thread);
    }

    onClickAddFollowers() {
        this.props.dropdown.close();
        const action = {
            type: "ir.actions.act_window",
            res_model: "mail.followers.edit",
            view_mode: "form",
            views: [[false, "form"]],
            name: _t("Add followers to this document"),
            target: "new",
            context: {
                default_res_model: this.props.thread.model,
                default_res_ids: [this.props.thread.id],
                dialog_size: "medium",
                form_view_ref: "mail.mail_followers_list_edit_form",
            },
        };
        this.action.doAction(action, {
            onClose: () => {
                this.props.onAddFollowers?.();
            },
        });
    }

    async onClickFollow() {
        const { thread } = this.props;
        await thread.follow();
        this.props.onFollowerChanged?.(thread);
        this.props.dropdown.close();
    }

    async onClickUnfollow() {
        const { thread } = this.props;
        if (thread.selfFollower) {
            await thread.selfFollower.remove();
            this.props.onFollowerChanged?.(thread);
        }
        this.props.dropdown.close();
    }

    async onClickEdit() {
        this.env.services.dialog.add(FollowerSubtypeDialog, {
            follower: this.props.thread.selfFollower,
            onFollowerChanged: (thread) => this.props.onFollowerChanged?.(thread),
        });
        this.props.dropdown.close();
    }
}
