# Labbench walkthrough

Screens show fictional records at 1440 and 390 CSS pixels. Switch roles in the same browser profile to follow a single record.

| Step | Laptop | Phone |
| --- | --- | --- |
| Open the problem | [Desktop](screens/workspace-1440.png) | [Mobile](screens/workspace-390.png) |
| Edit a solution | [Desktop](screens/code-1440.png) | [Mobile](screens/code-390.png) |
| Inspect the first failing case | [Desktop](screens/run-1440.png) | [Mobile](screens/run-390.png) |
| Confirm a submission | [Desktop](screens/confirm-1440.png) | [Mobile](screens/confirm-390.png) |
| Check the locked answer | [Desktop](screens/submitted-1440.png) | [Mobile](screens/submitted-390.png) |
| Review progress as faculty | [Desktop](screens/monitor-1440.png) | [Mobile](screens/monitor-390.png) |
| Read an attempt | [Desktop](screens/review-1440.png) | [Mobile](screens/review-390.png) |
| Review recorded events | [Desktop](screens/events-1440.png) | [Mobile](screens/events-390.png) |
| Read a faculty comment | [Desktop](screens/feedback-1440.png) | [Mobile](screens/feedback-390.png) |
| Choose a task | [Desktop](screens/assignments-1440.png) | [Mobile](screens/assignments-390.png) |
| Review the exam policy | [Desktop](screens/exam-1440.png) | [Mobile](screens/exam-390.png) |
| Browse the problem bank | [Desktop](screens/bank-1440.png) | [Mobile](screens/bank-390.png) |
| Import sample exercises | [Desktop](screens/import-1440.png) | [Mobile](screens/import-390.png) |
| Schedule practice as a coordinator | [Desktop](screens/post-1440.png) | [Mobile](screens/post-390.png) |

## Problems found and fixed

| Workflow | What went wrong | What to check |
| --- | --- | --- |
| Labbench workspace | Editing a solution could leave the last passing result on display. | Edit after running. Students see **Rerun needed**. Faculty see **Code changed** after the edit saves. Run again to update the result. |
| Lab monitor | Overdue drafts still looked active. | A closed task distinguishes submitted work, unsubmitted drafts and missing attempts. The assignment name wraps on small screens. |
| Coordinator posting | An empty section was easy to select by mistake. A posting confirmation could appear above the visible part of the list. | An unpopulated section requires confirmation. Post to CSE Regular from the bottom of the problem bank. **View assignment** is immediately visible and opens that assignment in the monitor. |

See the [build and test instructions](../README.md#production-build-and-local-checks).
