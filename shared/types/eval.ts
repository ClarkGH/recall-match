// Saved eval runs (eval/runs/*.json). Format: docs/specs/eval.md#run-files.
import type { Cutoffs } from "../utils/match-strength.ts";
import type { MatchResponse } from "./match.ts";

export type GoldenKind = "part" | "problem" | "none";
export type Split = "tune" | "test";

export type RankedCampaign = { campaign: string; score: number; grade: number };

export type ProblemMetrics = { hit3: boolean; ndcg5: number; found: boolean; noise: number };
export type NoneMetrics = { quiet: boolean };
export type PartMetrics = { exact: boolean };

export type QueryRecord = {
    id: string;
    kind: GoldenKind;
    split: Split;
    via: MatchResponse["via"];
    expected: Record<string, number>;
    ranked: RankedCampaign[];
    shown: string[];
    metrics: ProblemMetrics | NoneMetrics | PartMetrics;
};

export type SplitSummary = {
    problem: number;
    hit3: number;
    ndcg5: number;
    found: number;
    noise: number;
    none: number;
    quiet: number;
    part: number;
    exact: number;
};

export type RunFile = {
    format: 1;
    label: string;
    ranAt: string;
    dataAsOf: string;
    embeddingModel: string;
    goldenVersion: number;
    unreviewed: number;
    cutoffs: Cutoffs;
    queries: QueryRecord[];
    summary: Record<Split, SplitSummary>;
};

// eval/campaigns.json: names for the campaign ids in runs, so the viewer needs no database.
export type CampaignNames = {
    dataAsOf: string;
    campaigns: Record<string, { manufacturer: string; components: string[] }>;
};
