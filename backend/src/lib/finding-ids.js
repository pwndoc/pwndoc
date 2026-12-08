function fieldMatches(entry, fieldId) {
    return String(entry.customField?._id ?? entry.customField) === fieldId;
}

function eligibleField(field) {
    return field && ['finding', 'vulnerability'].includes(field.display)
        && !field.displaySub && field.fieldType === 'input';
}

function buildPlan(findings, fieldId, prefix, scoreOf) {
    if (typeof prefix !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}-$/.test(prefix))
        throw new Error('Enter a prefix ending with a hyphen, for example BMT-2026-.');

    return findings.map((finding, index) => {
        const fields = (finding.customFields || []).filter(entry => fieldMatches(entry, fieldId));
        if (fields.length > 1 || (fields.length && typeof fields[0].text !== 'string'))
            throw new Error('A finding has duplicate or invalid values for the selected field.');
        const score = scoreOf(finding);
        return {
            id: String(finding._id),
            title: finding.title,
            index,
            score: Number.isFinite(score) && score >= 0 && score <= 10 ? score : null,
            current: fields[0]?.text ?? '',
            exists: fields.length === 1
        };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.id.localeCompare(b.id))
        .map((row, index) => ({...row, proposed: prefix + String(index + 1).padStart(3, '0')}));
}

module.exports = {buildPlan, eligibleField, fieldMatches};
