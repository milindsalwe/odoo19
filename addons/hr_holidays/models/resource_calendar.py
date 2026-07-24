# Part of Odoo. See LICENSE file for full copyright and licensing details.

from odoo import api, fields, models


class ResourceCalendar(models.Model):
    _inherit = "resource.calendar"

    associated_leaves_count = fields.Integer("Time Off Count", compute='_compute_associated_leaves_count')
    leave_accrual_plan_id = fields.Many2one(
        string="Accrual Plan",
        comodel_name="hr.leave.accrual.plan",
        index="btree_not_null",
        help="",
    )
    accrual_work_entry_type = fields.Many2one(
        string="Accrual Time Type",
        comodel_name="hr.work.entry.type",
        index="btree_not_null",
        help="",
    )

    def _compute_associated_leaves_count(self):
        leaves_read_group = self.env['resource.calendar.leaves']._read_group(
            [('resource_id', '=', False), '|', ('calendar_id', 'in', self.ids), ('calendar_id', '=', False)],
            ['calendar_id'],
            ['__count'],
        )
        result = {calendar.id if calendar else 'global': count for calendar, count in leaves_read_group}
        global_leave_count = result.get('global', 0)
        for calendar in self:
            calendar.associated_leaves_count = result.get(calendar.id, 0) + global_leave_count

    @api.model_create_multi
    def create(self, vals_list):
        res = super().create(vals_list)
        for vals in vals_list:
            if "leave_accrual_plan_id" in vals or "accrual_work_entry_type" in vals:
                self.env["hr.employee"].sudo().search(
                    domain=[
                        ('company_id', '=', self.company_id.id),
                        ('resource_calendar_id', '=', self.id),
                    ],
                )._action_trigger_accrual_plan_working_schedule(self.id)
        return res

    def write(self, vals):
        res = super().write(vals)
        if 'leave_accrual_plan_id' in vals or 'accrual_work_entry_type' in vals:
            self.env["hr.employee"].sudo().search(
                domain=[
                    ('company_id', '=', self.company_id.id),
                    ('resource_calendar_id', '=', self.id),
                ],
            )._action_trigger_accrual_plan_working_schedule(self.id)
        return res
