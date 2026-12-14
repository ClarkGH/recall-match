<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import type { QueryRecord } from "#shared/types/eval";
import { compareRuns, summaryRows } from "#shared/utils/eval-compare";
import {
    componentLabel, defaultPair, filterRows, joinRuns, newestFirst, passed, type RowFilter, type ViewerData, type ViewRow,
} from "#shared/utils/eval-view";

useHead({ title: "How well does this work? · Recall match" });

const { data, error } = await useFetch<ViewerData>("/api/evals");

const runs = computed(() => newestFirst(data.value?.runs ?? []));
const names = computed(() => data.value?.names ?? {});
const pair = defaultPair(runs.value);
const fileA = ref(pair.a);
const fileB = ref(pair.b);
const runA = computed(() => runs.value.find((r) => r.file === fileA.value));
const runB = computed(() => runs.value.find((r) => r.file === fileB.value));
const latest = computed(() => runB.value ?? runA.value);

const runItems = computed(() => runs.value.map((r) => ({ label: `${r.label} (${r.ranAt.slice(0, 10)})`, value: r.file })));
const splitItems = [{ label: "All splits", value: "all" }, { label: "Test", value: "test" }, { label: "Tune", value: "tune" }];
const kindItems = [
    { label: "All kinds", value: "all" },
    { label: "Plain words", value: "problem" },
    { label: "No recall to find", value: "none" },
    { label: "Part number", value: "part" },
];
const KIND_LABEL = { problem: "Plain words", none: "No recall to find", part: "Part number" } as const;

const filter = reactive<RowFilter>({ split: "all", kind: "all", onlyDiffer: false, onlyFails: false });
const allRows = computed(() => joinRuns(runA.value, runB.value));
const rows = computed(() => filterRows(allRows.value, filter));

const totals = computed(() => {
    const a = runA.value && summaryRows(runA.value.summary.test);
    const b = runB.value && summaryRows(runB.value.summary.test);
    const metrics = Object.keys(a ?? b ?? {}) as (keyof NonNullable<typeof a>)[];
    return metrics.map((metric) => ({ metric, a: a?.[metric] ?? "–", b: b?.[metric] ?? "–" }));
});
const comparison = computed(() => (runA.value && runB.value ? compareRuns(runA.value, runB.value) : undefined));
const testSize = computed(() => (latest.value ? latest.value.summary.test.problem + latest.value.summary.test.none : 0));

const columns: TableColumn<ViewRow>[] = [
    // On phones each row stacks (tableUi), and the toggle moves below the row's text.
    { id: "expand", meta: { class: { td: "max-sm:order-last" } } },
    { accessorKey: "query", header: "Search" },
    { accessorKey: "expected", header: "Should find" },
    { id: "a", header: "A" },
    { id: "b", header: "B" },
];
const expanded = ref<Record<string, boolean>>({});
const tableUi = {
    base: "max-sm:block",
    thead: "max-sm:hidden",
    tbody: "max-sm:block",
    tr: "max-sm:flex max-sm:flex-col max-sm:border-b max-sm:border-default max-sm:py-3",
    td: "max-sm:border-0 max-sm:px-0 max-sm:py-1",
};

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });
const cutoffText = (r: { cutoffs: { possible: number; strong: number | null } }) =>
    `shown from ${r.cutoffs.possible}, strong from ${r.cutoffs.strong ?? "never"}`;

function campaignText(id: string) {
    const name = names.value[id];
    return name ? name.components.map(componentLabel).join("; ") : "";
}

function viaText(q: QueryRecord) {
    if (q.via === "part") return "Found by part number, no AI call.";
    if (q.via === "none") return "Part number not in any recall for this car, no AI call.";
    return "Ranked by meaning; showing the top 5.";
}
</script>

<template>
    <main class="mx-auto max-w-5xl px-5 py-10 sm:py-14">
        <ULink
            to="/"
            class="text-sm underline"
        >← Back to search</ULink>
        <h1 class="mt-4 text-3xl font-semibold tracking-tight text-highlighted">
            How well does this work?
        </h1>
        <p class="mt-3 max-w-2xl text-toned">
            Each test run makes the same set of searches and checks every result against the recalls a person expects.
            Pick two runs to compare. A search passes when it shows a recall it should, shows nothing when there's no
            recall to find, or finds exactly the recall that lists a part number.
        </p>

        <p
            v-if="error"
            class="mt-6 text-error"
        >
            The test runs couldn't be loaded.
        </p>
        <p
            v-else-if="!runs.length"
            class="mt-6"
        >
            No test runs saved yet.
        </p>

        <template v-else-if="latest">
            <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">
                <li>
                    The expected answers were drafted with AI help.
                    <template v-if="latest.unreviewed">
                        {{ latest.unreviewed }} of {{ latest.queries.length }} haven't been checked by a person yet.
                    </template>
                    <template v-else>
                        A person has checked all {{ latest.queries.length }}.
                    </template>
                </li>
                <li>
                    Totals use the {{ testSize }} test searches the score cut-offs weren't tuned on.
                    That's a small sample: one search moves a share by about {{ Math.round(100 / (testSize || 1)) }} points.
                </li>
                <li>Recall data as of {{ formatDate(latest.dataAsOf) }}. A miss never means a car has no recall.</li>
            </ul>

            <div class="mt-6 grid gap-3 sm:grid-cols-2">
                <UFormField label="Run A">
                    <USelect
                        v-model="fileA"
                        :items="runItems"
                        placeholder="Pick a run"
                        class="w-full"
                    />
                </UFormField>
                <UFormField label="Run B">
                    <USelect
                        v-model="fileB"
                        :items="runItems"
                        placeholder="Pick a run"
                        class="w-full"
                    />
                </UFormField>
            </div>

            <section class="mt-8">
                <h2 class="text-lg font-semibold">
                    Totals on the test searches
                </h2>
                <table class="mt-3 w-full text-sm">
                    <thead>
                        <tr class="border-b border-default text-left">
                            <th class="py-2 font-medium" />
                            <th class="py-2 font-medium">
                                A <span class="font-normal text-muted">{{ runA ? cutoffText(runA) : "" }}</span>
                            </th>
                            <th class="py-2 font-medium">
                                B <span class="font-normal text-muted">{{ runB ? cutoffText(runB) : "" }}</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="row in totals"
                            :key="row.metric"
                            class="border-b border-default"
                        >
                            <td class="py-2">
                                {{ row.metric }}
                            </td>
                            <td class="py-2 tabular-nums">
                                {{ row.a }}
                            </td>
                            <td class="py-2 tabular-nums">
                                {{ row.b }}
                            </td>
                        </tr>
                    </tbody>
                </table>
                <div
                    v-if="comparison"
                    class="mt-3 space-y-1 text-sm"
                >
                    <p class="font-medium">
                        By the rule written before any run: {{ comparison.adopt ? "use B's cut-offs." : "keep A's cut-offs." }}
                    </p>
                    <p
                        v-for="reason in comparison.reasons"
                        :key="reason"
                        class="text-muted"
                    >
                        {{ reason }}
                    </p>
                    <p
                        v-for="warning in comparison.warnings"
                        :key="warning"
                        class="text-warning"
                    >
                        Note: {{ warning }}
                    </p>
                </div>
            </section>

            <section class="mt-10">
                <h2 class="text-lg font-semibold">
                    Every search
                </h2>
                <div class="mt-3 flex flex-wrap items-center gap-3">
                    <USelect
                        v-model="filter.split"
                        :items="splitItems"
                        aria-label="Split"
                    />
                    <USelect
                        v-model="filter.kind"
                        :items="kindItems"
                        aria-label="Kind"
                    />
                    <UCheckbox
                        v-model="filter.onlyDiffer"
                        label="Only where A and B show different recalls"
                    />
                    <UCheckbox
                        v-model="filter.onlyFails"
                        label="Only fails"
                    />
                    <span class="text-sm text-muted">{{ rows.length }} of {{ allRows.length }}</span>
                </div>

                <UTable
                    v-model:expanded="expanded"
                    :data="rows"
                    :columns="columns"
                    :get-row-id="(row: ViewRow) => row.id"
                    :ui="tableUi"
                    class="mt-3"
                >
                    <template #expand-cell="{ row }">
                        <UButton
                            :icon="row.getIsExpanded() ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                            color="neutral"
                            variant="ghost"
                            size="xs"
                            :aria-label="row.getIsExpanded() ? 'Hide results' : 'Show results'"
                            @click="row.toggleExpanded()"
                        >
                            <span class="sm:hidden">{{ row.getIsExpanded() ? "Hide results" : "Show results" }}</span>
                        </UButton>
                    </template>
                    <template #query-cell="{ row }">
                        <div class="whitespace-normal">
                            <p>“{{ row.original.query }}”</p>
                            <p class="text-xs text-muted">
                                {{ row.original.vehicle }} · {{ KIND_LABEL[row.original.kind] }} · {{ row.original.split }}
                            </p>
                        </div>
                    </template>
                    <template #expected-cell="{ row }">
                        <div class="whitespace-normal">
                            <p
                                v-if="!Object.keys(row.original.expected).length"
                                class="text-muted"
                            >
                                Nothing
                            </p>
                            <p
                                v-for="(grade, id) in row.original.expected"
                                :key="id"
                            >
                                {{ id }}<span
                                    v-if="grade === 1"
                                    class="text-muted"
                                > (related)</span>
                                <span class="block text-xs text-muted">{{ campaignText(String(id)) }}</span>
                            </p>
                        </div>
                    </template>
                    <template
                        v-for="side in (['a', 'b'] as const)"
                        :key="side"
                        #[`${side}-cell`]="{ row }"
                    >
                        <span class="mr-2 text-sm text-muted sm:hidden">Run {{ side.toUpperCase() }}</span>
                        <UBadge
                            v-if="row.original[side]"
                            :color="passed(row.original[side]!) ? 'success' : 'error'"
                            variant="subtle"
                        >
                            {{ passed(row.original[side]!) ? "Pass" : "Fail" }}
                        </UBadge>
                        <span
                            v-else
                            class="text-xs text-muted"
                        >Not in this run</span>
                    </template>
                    <template #expanded="{ row }">
                        <div class="grid gap-6 whitespace-normal sm:grid-cols-2">
                            <div
                                v-for="side in (['a', 'b'] as const)"
                                :key="side"
                            >
                                <p class="font-medium">
                                    {{ side.toUpperCase() }}
                                </p>
                                <template v-if="row.original[side]">
                                    <p class="text-xs text-muted">
                                        {{ viaText(row.original[side]!) }}
                                    </p>
                                    <ol class="mt-2 space-y-2 text-sm">
                                        <li
                                            v-for="(hit, i) in row.original[side]!.ranked.slice(0, 5)"
                                            :key="hit.campaign"
                                            :class="row.original[side]!.shown.includes(hit.campaign) ? '' : 'opacity-50'"
                                        >
                                            <span class="tabular-nums text-muted">{{ i + 1 }}.</span>
                                            {{ hit.campaign }}
                                            <span
                                                v-if="row.original[side]!.via === 'words'"
                                                class="tabular-nums text-muted"
                                            > · {{ hit.score.toFixed(3) }}</span>
                                            <UBadge
                                                v-if="hit.grade"
                                                size="sm"
                                                variant="subtle"
                                                color="success"
                                                class="ml-1"
                                            >
                                                {{ hit.grade === 2 ? "expected" : "related" }}
                                            </UBadge>
                                            <span
                                                v-if="!row.original[side]!.shown.includes(hit.campaign)"
                                                class="text-xs text-muted"
                                            > · below the cut-off, not shown</span>
                                            <span class="block text-xs text-muted">{{ campaignText(hit.campaign) }}</span>
                                        </li>
                                    </ol>
                                    <p
                                        v-if="!row.original[side]!.ranked.length"
                                        class="mt-2 text-sm text-muted"
                                    >
                                        Nothing found.
                                    </p>
                                </template>
                                <p
                                    v-else
                                    class="text-sm text-muted"
                                >
                                    Not in this run.
                                </p>
                            </div>
                        </div>
                    </template>
                </UTable>
            </section>
        </template>
    </main>
</template>
