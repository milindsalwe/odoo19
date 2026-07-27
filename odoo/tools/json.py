import json as _json
import types
from collections.abc import Mapping
from datetime import date, datetime

from .binary import BinaryValue
from .func import lazy


simple = types.SimpleNamespace(
    loads=_json.loads,
    dumps=_json.dumps,
)

def json_default(obj):
    from odoo import fields  # noqa: PLC0415
    if isinstance(obj, datetime):
        return fields.Datetime.to_string(obj)
    if isinstance(obj, date):
        return fields.Date.to_string(obj)
    if isinstance(obj, lazy):
        return obj._value
    if isinstance(obj, Mapping):
        return dict(obj)
    if isinstance(obj, bytes):
        return obj.decode()
    if isinstance(obj, BinaryValue):
        return obj.content.decode()
    if isinstance(obj, fields.Domain):
        return list(obj)
    if (as_dict_func := getattr(obj, 'as_dict', None)) and callable(as_dict_func):
        return as_dict_func()
    return str(obj)


def stringify_keys(obj):
    """Recursively convert mapping keys to strings.

    Webhook sample payloads may contain mappings with non-string keys,
    such as ``frozendict`` instances. Since ``json.dumps`` requires
    JSON-compatible mapping keys, such payloads must be normalized before
    serialization.
    """

    if isinstance(obj, Mapping):
        return {
            str(k): stringify_keys(v)
            for k, v in obj.items()
        }

    return obj
