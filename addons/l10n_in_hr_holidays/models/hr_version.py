# Part of Odoo. See LICENSE file for full copyright and licensing details.

from collections import defaultdict
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from odoo import models


class HrVersion(models.Model):
    _inherit = 'hr.version'

    def _get_version_work_entries_values(self, date_start, date_stop):
        result = super()._get_version_work_entries_values(date_start, date_stop)
        in_versions = self.filtered(lambda version: version.company_id.country_id.code == 'IN')
        if not in_versions:
            return result

        start_dt = date_start.replace(tzinfo=UTC) if not date_start.tzinfo else date_start
        end_dt = date_stop.replace(tzinfo=UTC) if not date_stop.tzinfo else date_stop

        exceptional_days = self.env['hr.leave']._get_exceptional_holidays(start_dt, end_dt)
        if not exceptional_days:
            return result

        exceptional_dates = set()
        for holiday in exceptional_days:
            hstart = holiday.date_from.date()
            hend = holiday.date_to.date()
            exceptional_dates.update(
                hstart + timedelta(days=i) for i in range((hend - hstart).days + 1)
            )

        for version in in_versions:
            calendar = version.resource_calendar_id
            version_dates = {
                d for d in exceptional_dates
                if start_dt.date() <= d <= end_dt.date() and not calendar._works_on_date(d)
            }
            if not version_dates:
                continue

            approved_leaves = self.env['hr.leave'].sudo().search([
                ('employee_id', '=', version.employee_id.id),
                ('state', '=', 'validate'),
                ('date_from', '<=', end_dt),
                ('date_to', '>=', start_dt),
            ])

            leave_type_by_date = {}
            for leave in approved_leaves:
                lstart = leave.date_from.date()
                lend = leave.date_to.date()
                for d in version_dates:
                    if lstart <= d <= lend:
                        leave_type_by_date[d] = leave.work_entry_type_id

            # leave_dates = set(leave_type_by_date.keys())
            # attendance_dates = version_dates - leave_dates

            # if attendance_dates:
            #     result += version._l10n_in_get_exceptional_day_attendance_vals(attendance_dates)
            # if leave_dates:
            #     result += version._l10n_in_get_exceptional_day_leave_vals(leave_type_by_date)

        return result


    def _l10n_in_get_exceptional_day_leave_vals(self, leave_type_by_date):
        """Generate leave work entries for exceptional dates that are covered
        by an approved leave, using the same hour template as a normal
        working day but stamped with the leave's own work entry type.
        """
        self.ensure_one()

        calendar = self.resource_calendar_id
        employee = self.employee_id
        tz = ZoneInfo(self._get_tz())

        template_lines = calendar.attendance_ids
        if not template_lines:
            return []

        reference_dayofweek = template_lines[0].dayofweek
        reference_lines = template_lines.filtered(
            lambda a: a.dayofweek == reference_dayofweek and a.hour_to > a.hour_from
        )
        if not reference_lines:
            return []

        vals_list = []
        for leave_date, work_entry_type in leave_type_by_date.items():
            if not work_entry_type:
                continue
            day_midnight = datetime.combine(leave_date, time.min, tzinfo=tz)
            for line in reference_lines:
                interval_start = day_midnight + timedelta(hours=line.hour_from)
                interval_stop = day_midnight + timedelta(hours=line.hour_to)
                vals_list.append({
                    'date_start': interval_start.astimezone(UTC).replace(tzinfo=None),
                    'date_stop': interval_stop.astimezone(UTC).replace(tzinfo=None),
                    'work_entry_type_id': work_entry_type,
                    'employee_id': employee,
                    'version_id': self,
                    'company_id': self.company_id,
                })
        return vals_list

    def _l10n_in_get_exceptional_day_attendance_vals(self, exceptional_dates):
        self.ensure_one()
        calendar = self.resource_calendar_id
        employee = self.employee_id
        tz = ZoneInfo(self._get_tz())
        work_entry_type = self.env.ref('hr_work_entry.in_work_entry_type_attendance')

        template_lines = calendar.attendance_ids
        if not template_lines:
            return []

        reference_dayofweek = template_lines[0].dayofweek
        reference_lines = template_lines.filtered(
            lambda a: a.dayofweek == reference_dayofweek and a.hour_to > a.hour_from
        )
        if not reference_lines:
            return []

        vals_list = []
        for exceptional_date in exceptional_dates:
            day_midnight = datetime.combine(exceptional_date, time.min, tzinfo=tz)
            for line in reference_lines:
                interval_start = day_midnight + timedelta(hours=line.hour_from)
                interval_stop = day_midnight + timedelta(hours=line.hour_to)
                vals_list.append({
                    'date_start': interval_start.astimezone(UTC).replace(tzinfo=None),
                    'date_stop': interval_stop.astimezone(UTC).replace(tzinfo=None),
                    'work_entry_type_id': work_entry_type,
                    'employee_id': employee,
                    'version_id': self,
                    'company_id': self.company_id,
                })
        return vals_list