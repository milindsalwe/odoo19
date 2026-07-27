import os
import time
from datetime import timedelta
from threading import Event
from unittest.mock import patch

from freezegun import freeze_time

from odoo.sql_db import SQL
from odoo.tests import HttpCase, mute_logger, new_test_user

from odoo.addons.bus.session_helpers import _query_params_by_dbname, find_invalid_sessions
from odoo.addons.bus.tests.common import WebsocketCase
from odoo.addons.bus.websocket import CloseCode, WebsocketConnectionHandler


class TestWebsocketCheckSession(WebsocketCase, HttpCase):
    def test_update_cache_when_registry_changes(self):
        dbname = self.env.cr.dbname
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        find_invalid_sessions(self.env.cr, [bob_session])
        params = _query_params_by_dbname[dbname]["query_params"]
        find_invalid_sessions(self.env.cr, [bob_session])
        # Fresh registry: the cached query shape is reused as-is.
        self.assertIs(params, _query_params_by_dbname[dbname]["query_params"])

        current_registry_sequence = self.env.registry.registry_sequence
        _query_params_by_dbname.pop(dbname, None)
        # Signaling is patched during test, simulate the entry being stored from an
        # old registry.
        with patch.object(self.env.registry, "registry_sequence", current_registry_sequence - 1):
            find_invalid_sessions(self.env.cr, [bob_session])
        stale_params = _query_params_by_dbname[dbname]["query_params"]
        find_invalid_sessions(self.env.cr, [bob_session])
        next_params = _query_params_by_dbname[dbname]["query_params"]
        # Registry moved on since the stored entry: the shape is rebuilt.
        self.assertIsNot(stale_params, next_params)
        find_invalid_sessions(self.env.cr, [bob_session])
        # Fresh again: reused.
        self.assertIs(next_params, _query_params_by_dbname[dbname]["query_params"])

    def test_find_invalid_sessions_cache_reuse(self):
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        jane = new_test_user(self.env, "jane", groups="base.group_user")
        jane_session = self.authenticate(jane.login, jane.password)
        # Cold cache for both uids: rebuild-and-cache path, a single combined query.
        with self.assertQueryCount(1):
            self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session, jane_session]), set())
        # Warm cache for both uids: one freshness check + one combined query.
        with self.assertQueryCount(2):
            self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session, jane_session]), set())

    def test_find_invalid_sessions_cached_shape_is_uid_independent(self):
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        # Warm the (uid-independent) query shape with bob alone.
        find_invalid_sessions(self.env.cr, [bob_session])
        cached_shape = _query_params_by_dbname[self.env.cr.dbname]["query_params"]

        jane = new_test_user(self.env, "jane", groups="base.group_user")
        jane_session = self.authenticate(jane.login, jane.password)
        # jane was never seen when the shape was cached, yet validating her reuses the
        # same cached shape (only the per-user WHERE changes): one freshness check + one
        # combined query, and the cached shape object is left untouched.
        with self.assertQueryCount(2):
            self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session, jane_session]), set())
        self.assertIs(
            _query_params_by_dbname[self.env.cr.dbname]["query_params"],
            cached_shape,
        )

    def test_find_invalid_sessions_query_count_flat(self):
        sessions = []
        for i in range(5):
            user = new_test_user(self.env, f"batch_user_{i}", groups="base.group_user")
            sessions.append(self.authenticate(user.login, user.password))
        # Cold cache for every uid: still a single combined query, not one per user.
        with self.assertQueryCount(1):
            self.assertEqual(find_invalid_sessions(self.env.cr, sessions), set())

    def test_find_invalid_sessions_mixed(self):
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        jane = new_test_user(self.env, "jane", groups="base.group_user")
        jane_session = self.authenticate(jane.login, jane.password)
        jane.password = "jane_new_password"
        invalid_sids = find_invalid_sessions(self.env.cr, [bob_session, jane_session])
        self.assertEqual(invalid_sids, {jane_session.sid})

    def test_find_invalid_sessions_token_field_change(self):
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        # Valid before any credential change.
        self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session]), set())
        bob.password = "bob_new_password"
        # Changing a field that feeds the session token invalidates the session.
        self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session]), {bob_session.sid})

    def test_find_invalid_sessions_respects_where_override(self):
        """An override adding conditions to `where` must be honored for the uid it
        applies to, not silently dropped by the `IN`-only fast path used for uids
        whose `where` is still the plain id filter."""
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        jane = new_test_user(self.env, "jane", groups="base.group_user")
        jane_session = self.authenticate(jane.login, jane.password)

        ResUsers = type(self.env["res.users"])
        original = ResUsers._get_session_token_query_params

        def patched(self):
            params = original(self)
            if self.id == jane.id:
                params = {**params, "where": SQL("%s AND FALSE", params["where"])}
            return params

        with patch.object(ResUsers, "_get_session_token_query_params", patched):
            invalid_sids = find_invalid_sessions(self.env.cr, [bob_session, jane_session])
        self.assertEqual(invalid_sids, {jane_session.sid})

    def test_find_invalid_sessions_shape_divergence(self):
        """A uid whose token query has a different shape (its own SELECT list)
        must be fetched with its own query and decoded with its own cursor
        description, not merged with the other shapes' rows."""
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        jane = new_test_user(self.env, "jane", groups="base.group_user")

        ResUsers = type(self.env["res.users"])
        original = ResUsers._get_session_token_query_params

        def patched(self):
            params = original(self)
            if self.id == jane.id:
                params = {
                    **params,
                    "select": SQL("%s, 42 as extra_shape_column", params["select"]),
                }
            return params

        with patch.object(ResUsers, "_get_session_token_query_params", patched):
            # Authenticate under the patch: jane's session token is computed
            # with the extra column in its key material.
            jane_session = self.authenticate(jane.login, jane.password)
            invalid_sids = find_invalid_sessions(self.env.cr, [bob_session, jane_session])
        self.assertEqual(invalid_sids, set())

    def test_find_invalid_sessions_missing_token(self):
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        bob_session["session_token"] = None
        self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session]), {bob_session.sid})

    def test_find_invalid_sessions_deletion_time(self):
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        with freeze_time() as frozen_time:
            bob_session["deletion_time"] = time.time() + 3600
            self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session]), set())
            frozen_time.tick(delta=timedelta(hours=2))
            self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session]), {bob_session.sid})

    def test_find_invalid_sessions_deleted_user(self):
        bob = new_test_user(self.env, "bob", groups="base.group_user")
        bob_session = self.authenticate(bob.login, bob.password)
        bob.unlink()
        self.assertEqual(find_invalid_sessions(self.env.cr, [bob_session]), {bob_session.sid})

    def test_find_invalid_sessions_empty(self):
        self.assertEqual(find_invalid_sessions(self.env.cr, []), set())

    def test_user_login(self):
        websocket = self.websocket_connect()
        new_test_user(self.env, login='test_user', password='Password!1')
        self.authenticate('test_user', 'Password!1')
        # The session with whom the websocket connected has been
        # deleted. WebSocket should disconnect in order for the
        # session to be updated.
        self.subscribe(websocket, wait_for_dispatch=False)
        self.assert_close_with_code(websocket, CloseCode.SESSION_EXPIRED)

    def test_user_logout_incoming_message(self):
        new_test_user(self.env, login='test_user', password='Password!1')
        user_session = self.authenticate('test_user', 'Password!1')
        websocket = self.websocket_connect(cookie=f'session_id={user_session.sid};')
        self.url_open(
            '/web/session/logout',
            method='POST',
            data={
                "csrf_token": self.csrf_token(),
            },
        )
        # The session with whom the websocket connected has been
        # deleted. WebSocket should disconnect in order for the
        # session to be updated.
        self.subscribe(websocket, wait_for_dispatch=False)
        self.assert_close_with_code(websocket, CloseCode.SESSION_EXPIRED)

    def test_user_logout_outgoing_message(self):
        new_test_user(self.env, login='test_user', password='Password!1')
        user_session = self.authenticate('test_user', 'Password!1')
        websocket = self.websocket_connect(cookie=f'session_id={user_session.sid};')
        self.subscribe(websocket, ['channel1'], self.env['bus.bus']._bus_last_id())
        self.url_open(
            '/web/session/logout',
            method='POST',
            data={
                "csrf_token": self.csrf_token(),
            },
        )
        # Simulate postgres notify. The session with whom the websocket
        # connected has been deleted. WebSocket should be closed without
        # receiving the message.
        self.env['bus.bus']._sendone('channel1', 'notif type', 'message')
        self.trigger_notification_dispatching()
        self.assert_close_with_code(websocket, CloseCode.SESSION_EXPIRED)

    @patch.dict(os.environ, {"ODOO_BUS_PUBLIC_SAMESITE_WS": "True"})
    def test_public_configuration(self):
        new_test_user(self.env, login='test_user', password='Password!1')
        user_session = self.authenticate('test_user', 'Password!1')
        serve_forever_called_event = Event()
        original_serve_forever = WebsocketConnectionHandler._serve_forever

        def serve_forever(websocket, *args):
            original_serve_forever(websocket, *args)
            self.assertNotEqual(websocket._session.sid, user_session.sid)
            self.assertNotEqual(websocket._session.uid, user_session.uid)
            serve_forever_called_event.set()

        with (
            patch.object(
                WebsocketConnectionHandler,
                '_serve_forever',
                side_effect=serve_forever,
            ) as mock,
            mute_logger('odoo.addons.bus.websocket'),
        ):
            ws = self.websocket_connect(
                cookie=f'session_id={user_session.sid};',
                origin='http://example.com',
            )
            self.assertTrue(
                ws.getheaders().get('set-cookie').startswith(f'session_id={user_session.sid}'),
                "The set-cookie response header must be the origin request session rather than the websocket session",
            )
            serve_forever_called_event.wait(timeout=5)
            self.assertTrue(mock.called)
