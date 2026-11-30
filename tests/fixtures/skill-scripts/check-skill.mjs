// Stand-in for scripts/skill/check-skill.mjs in the tests (SA_SKILL_SCRIPTS): ready when the tool passes --brand <id>
// (the real one fails without it), unless SA_FAKE_CHECK_FAIL lists the id (comma separated), which prints the missing items like the real one.
const a = process.argv, i = a.indexOf('--brand'), id = i > 0 ? a[i + 1] : '';
const list = String(process.env.SA_FAKE_CHECK_FAIL || '').split(','), staged = /[\\/]stage$/.test(process.env.SA_SKILLS_ROOT || '');
const fail = list.includes(id) || (staged && list.includes(id + '@stage')); // id@stage: only the staged copy of a draft fails
if (!id) { console.log('LỖI cần --brand'); process.exit(1); }
if (fail) { console.log('CHƯA SẴN SÀNG CHO social-autopilot, thiếu 2:\n  - nguồn tham khảo\n  - kênh'); process.exit(1); }
console.log('ĐẠT');
