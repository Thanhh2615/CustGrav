"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lookupConfiguredSubagentModel = lookupConfiguredSubagentModel;
exports.resolveConfiguredSubagentModel = resolveConfiguredSubagentModel;
const model_catalog_1 = require("./model-catalog");
const lastSegment = (value) => value.slice(value.lastIndexOf('/') + 1);
function classifyTierMatches(matches) {
    if (matches.length > 1)
        return { status: 'ambiguous' };
    const match = matches[0];
    return { status: match.enabled !== false ? 'active' : 'disabled', model: match };
}
/** Lookup a configured model across exact and alias tiers, distinguishing active, disabled, ambiguous, and missing. */
function lookupConfiguredSubagentModel(models, selector) {
    if (typeof selector !== 'string' || !selector.trim())
        return { status: 'missing' };
    const exactMatches = models.filter((model) => model.name === selector);
    if (exactMatches.length > 0) {
        return classifyTierMatches(exactMatches);
    }
    const alias = selector.replace(/^models\//, '');
    if (!alias.trim())
        return { status: 'missing' };
    const aliasTail = lastSegment(alias);
    // A looser tier is only consulted when every stricter tier found nothing, so a
    // fuzzy match can never make an alias that used to be unique ambiguous.
    const tiers = [
        (model) => (0, model_catalog_1.catalogModelSlug)(model, models) === alias || (0, model_catalog_1.localModelSlug)(model) === alias,
        (model) => model.name === `models/${alias}` ||
            [model.displayName, model.externalModelName].some((name) => name === selector || name === alias),
        (model) => aliasTail.length > 0 &&
            [model.name, model.externalModelName].some((name) => typeof name === 'string' && lastSegment(name) === aliasTail),
    ];
    for (const tier of tiers) {
        const matches = models.filter(tier);
        if (matches.length > 0)
            return classifyTierMatches(matches);
    }
    return { status: 'missing' };
}
/** Resolve saved names first; ambiguous aliases and disabled entries never select another model. */
function resolveConfiguredSubagentModel(models, selector) {
    const result = lookupConfiguredSubagentModel(models, selector);
    return result.status === 'active' ? result.model : undefined;
}
//# sourceMappingURL=subagent-models.js.map