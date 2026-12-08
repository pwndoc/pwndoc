const assert = require('node:assert/strict');
const test = require('node:test');
const {buildPlan, eligibleField} = require('../src/lib/finding-ids');

const fieldId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const finding = (id, score, customFields = []) => ({_id: id, title: id, score, customFields});

test('assigns IDs across categories, sorts scores numerically, and puts missing scores after zero', () => {
    const findings = [finding('d', 9.8), finding('c', 10), finding('b', undefined), finding('a', 0)];
    findings[1].category = 'other';
    const rows = buildPlan(findings, fieldId, 'BMT-2026-', finding => finding.score);
    assert.deepEqual(rows.map(row => [row.id, row.score, row.proposed]), [
        ['c', 10, 'BMT-2026-001'], ['d', 9.8, 'BMT-2026-002'],
        ['a', 0, 'BMT-2026-003'], ['b', null, 'BMT-2026-004']
    ]);
    assert.deepEqual(findings.map(finding => finding._id), ['d', 'c', 'b', 'a']);
});

test('keeps ties stable after display reorder and reads legacy and embedded field IDs', () => {
    const findings = [
        finding('b', 8, [{customField: fieldId, text: 'OLD-B'}]),
        finding('a', 8, [{customField: {_id: fieldId}, text: 'OLD-A'}])
    ];
    const plan = data => buildPlan(data, fieldId, 'BMT-', finding => finding.score)
        .map(row => [row.id, row.current, row.proposed]);
    assert.deepEqual(plan(findings), [['a', 'OLD-A', 'BMT-001'], ['b', 'OLD-B', 'BMT-002']]);
    assert.deepEqual(plan(findings.toReversed()), plan(findings));
});

test('rejects duplicate values and prefixes unsuitable for IDs', () => {
    const entry = {customField: fieldId, text: 'OLD'};
    assert.throws(() => buildPlan([finding('a', 8, [entry, entry])], fieldId, 'BMT-', () => 8), /duplicate/);
    for (const prefix of ['', 'BMT', '<script>-', 'A'.repeat(65) + '-'])
        assert.throws(() => buildPlan([], fieldId, prefix, () => 8), /prefix/);
});

test('only accepts single-line fields applicable to every finding', () => {
    const field = {display: 'finding', fieldType: 'input', displaySub: ''};
    assert.equal(eligibleField(field), true);
    assert.equal(eligibleField({...field, displaySub: 'Web'}), false);
    assert.equal(eligibleField({...field, display: 'section'}), false);
    assert.equal(eligibleField({...field, fieldType: 'text'}), false);
});
