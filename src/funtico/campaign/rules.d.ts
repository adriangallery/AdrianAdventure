import type { CampaignStarRuleCondition, CampaignStarRules } from '../sdk/FunticoPhaserSDK';

export type MetricValues = Record<string, number | boolean | undefined>;
export type Tr = (key: string, params?: Record<string, string | number>) => string;

export declare function holds(c: CampaignStarRuleCondition, m: MetricValues): boolean;
export declare function allHold(cs: readonly CampaignStarRuleCondition[] | null | undefined, m: MetricValues): boolean;
export declare function evaluateRules(rules: CampaignStarRules | null | undefined, m: MetricValues): { isWin: boolean; stars: number; tiers: boolean[] };
export declare function parFromRules(rules: CampaignStarRules | null | undefined): number | null;
export declare function formatClock(s: number): string;
export declare function ruleLines(rules: CampaignStarRules | null | undefined, tr?: Tr): string[];
