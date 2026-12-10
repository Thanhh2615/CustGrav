import type { CustomModel } from './server';
import { type CatalogIdentity } from './model-catalog';
export type SubagentModelLookupStatus = 'active' | 'disabled' | 'ambiguous' | 'missing';
export interface SubagentModelLookupResult<T extends CatalogIdentity & {
    enabled?: boolean;
} = CustomModel> {
    status: SubagentModelLookupStatus;
    model?: T;
}
/** Lookup a configured model across exact and alias tiers, distinguishing active, disabled, ambiguous, and missing. */
export declare function lookupConfiguredSubagentModel<T extends CatalogIdentity & {
    enabled?: boolean;
}>(models: readonly T[], selector: string): SubagentModelLookupResult<T>;
/** Resolve saved names first; ambiguous aliases and disabled entries never select another model. */
export declare function resolveConfiguredSubagentModel(models: readonly CustomModel[], selector: string): CustomModel | undefined;
//# sourceMappingURL=subagent-models.d.ts.map