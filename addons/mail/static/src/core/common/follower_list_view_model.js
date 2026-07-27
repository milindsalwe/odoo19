import { fields, Record } from "@mail/model/export";
import { rpc } from "@web/core/network/rpc";

export class FollowerListView extends Record {
    /** @type {number} */
    id;
    followers = fields.Many("mail.followers");
    /** @type {number} */
    followersCount;
    thread = fields.One("mail.thread");

    get isFullyLoaded() {
        return this.followers.length >= this.followersCount;
    }

    async loadFollowers() {
        const { follower_ids, followers_count, store_data } = await rpc(
            "/mail/thread/get_followers",
            {
                thread_id: this.thread.id,
                thread_model: this.thread.model,
                offset: this.followers.length,
            }
        );
        if (!this.exists()) {
            return;
        }
        this.store.insert(store_data);
        this.followersCount = followers_count ?? this.followersCount;
        this.followers.add(...follower_ids);
    }
}

FollowerListView.register();
