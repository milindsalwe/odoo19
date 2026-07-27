import hashlib
import hmac
import time

from odoo.api import SUPERUSER_ID, Environment
from odoo.http.session import session_store
from odoo.sql_db import SQL
from odoo.tools.lru import LRU
from odoo.tools.misc import consteq

# The session-token query has a registry level shape (SELECT/FROM/JOIN/GROUP BY)
# and a per user WHERE (`res_users.id = <uid>`).
_query_params_by_dbname = LRU(8192)


def _get_session_token_query_params(cr, uids):
    """
    Retrieve the session token query parameters like
    `res.users@_get_session_token_query_params`, but with caching to avoid
    building the full registry. The cache is invalidated when
    `registry.registry_sequence` has changed.

    Only the registry level shape is cached (`SELECT`/`FROM`/`JOIN`/`GROUP BY`)
    as it is common to all users.

    The `WHERE` clause is added according to ``sessions``.
    """
    where = SQL("res_users.id IN %s", tuple(uids))
    cached = _query_params_by_dbname.get(cr.dbname)
    if cached is not None:
        cr.execute("SELECT MAX(id) FROM orm_signaling_registry")
        if cached["registry_sequence"] == cr.fetchone()[0]:
            return {**cached["query_params"], "where": where}
    uid = next(iter(uids))
    env = Environment(cr, SUPERUSER_ID, {})
    params = env["res.users"].browse(uid)._get_session_token_query_params()
    assert params["where"] == SQL("res_users.id = %s", uid), (
        "_get_session_token_query_params no longer returns a simple "
        "res_users.id = <id> WHERE clause. Update `find_invalid_sessions`."
    )
    del params["where"]  # User specific, to be replaced dynamically.
    _query_params_by_dbname[cr.dbname] = {
        "query_params": params,
        "registry_sequence": env.registry.registry_sequence,
    }
    return {**params, "where": where}


def find_invalid_sessions(cr, sessions):
    """Validate every given session.

    :param sessions: the sessions to validate.
    :returns: the ``sid`` of every session that failed validation.
    """
    # Remove outdated sessions.
    invalid_sids = set()
    now = time.time()
    uids = set()
    for session in sessions:
        session_store().delete_old_sessions(session)
        if "deletion_time" in session and session["deletion_time"] <= now:
            invalid_sids.add(session.sid)
        elif session.uid is not None:
            uids.add(session.uid)
    if not uids:
        return invalid_sids
    query_params = _get_session_token_query_params(cr, uids)
    cr.execute(
        SQL(
            "SELECT %(select)s FROM %(from)s %(joins)s WHERE %(where)s GROUP BY %(group_by)s",
            **query_params,
        ),
    )
    id_idx = next(i for i, column in enumerate(cr.description) if column.name == "id")
    token_keys_by_uid = {}
    for row in cr.fetchall():
        # Mirror `_session_token_get_values` then `_session_token_hash_compute`.
        field_values = tuple(
            (column.name, row[index]) for index, column in enumerate(cr.description)
        )
        key_tuple = tuple((k, v) for k, v in field_values if v is not None)
        token_keys_by_uid[row[id_idx]] = str(key_tuple).encode()
    for session in sessions:
        if session.uid is None:
            continue
        key = token_keys_by_uid.get(session.uid)
        token = key and hmac.new(key, session.sid.encode(), hashlib.sha256).hexdigest()
        if not (token and session.session_token and consteq(token, session.session_token)):
            invalid_sids.add(session.sid)
    return invalid_sids


def new_env(cr, session, *, set_lang=False):
    """
    Create a new environment. Make sure the transaction has a `default_env` and
    if requested, set the language of the user in the context.
    """
    uid = session.uid
    ctx = dict(session.context, lang=None)  # lang is not guaranteed to be correct
    env = Environment(cr, uid, ctx)
    if set_lang:
        lang = env["res.lang"]._get_code(ctx["lang"])
        env = env(context=dict(ctx, lang=lang))
    if not env.transaction.default_env:
        env.transaction.default_env = env
    return env
