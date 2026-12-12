<script setup lang="ts">
import type { MatchResponse, RecallResult } from "#shared/types/match";
import { MATCH_LABEL } from "#shared/utils/match-strength";
import { stripOpening } from "#shared/utils/recall-summary";

const NHTSA_RECALLS = "https://www.nhtsa.gov/recalls";

const make = ref<string>();
const model = ref<string>();
const year = ref<number>();
const query = ref("");

const makes = ref<string[]>([]);
const models = ref<string[]>([]);
const years = ref<number[]>([]);
const listError = ref("");

const response = ref<MatchResponse>();
const matching = ref(false);
const matchError = ref("");

function errorText(err: unknown, fallback: string) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 503) return "The recall data is being loaded. Try again in a few minutes.";
    if (status === 429) return "Plain-words search is paused until midnight UTC: today's budget is used up. Part-number searches still work.";
    return fallback;
}

async function loadList<T>(params: Record<string, string>, pick: (body: Record<string, T[]>) => T[] | undefined) {
    listError.value = "";
    try {
        return pick(await $fetch<Record<string, T[]>>("/api/vehicles", { params })) ?? [];
    } catch (err) {
        listError.value = errorText(err, "The vehicle list didn't load. Reload the page to try again.");
        return [];
    }
}

onMounted(async () => {
    makes.value = await loadList<string>({}, (b) => b.makes);
});

watch(make, async (value) => {
    model.value = undefined;
    year.value = undefined;
    models.value = [];
    years.value = [];
    if (value) models.value = await loadList<string>({ make: value }, (b) => b.models);
});

watch(model, async (value) => {
    year.value = undefined;
    years.value = [];
    if (make.value && value) years.value = await loadList<number>({ make: make.value, model: value }, (b) => b.years);
});

watch([make, model, year], () => {
    response.value = undefined;
});

const canSearch = computed(() => Boolean(make.value && model.value && year.value && query.value.trim()) && !matching.value);

async function search() {
    if (!canSearch.value) return;
    matching.value = true;
    matchError.value = "";
    try {
        response.value = await $fetch<MatchResponse>("/api/match", {
            method: "POST",
            body: { make: make.value, model: model.value, year: year.value, query: query.value },
        });
    } catch (err) {
        response.value = undefined;
        matchError.value = errorText(err, "Matching didn't work this time. Try again in a moment.");
    } finally {
        matching.value = false;
    }
}

function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

const dataDate = computed(() => response.value && formatDate(response.value.dataAsOf));

function strengthColor(result: RecallResult) {
    return result.strength === "possible" ? "neutral" : "primary";
}
</script>

<template>
    <main class="mx-auto max-w-2xl p-6 sm:p-8">
        <h1 class="text-2xl font-semibold">
            Recall match
        </h1>
        <p class="mt-2 text-muted">
            Pick your car, then type a part number or describe what's wrong. You'll see the NHTSA safety recalls that match.
        </p>

        <form
            class="mt-6 space-y-4"
            @submit.prevent="search"
        >
            <div class="grid gap-3 sm:grid-cols-3">
                <UFormField label="Make">
                    <USelectMenu
                        v-model="make"
                        :items="makes"
                        placeholder="Make"
                        virtualize
                        class="w-full"
                    />
                </UFormField>
                <UFormField label="Model">
                    <USelectMenu
                        v-model="model"
                        :items="models"
                        :disabled="!make"
                        placeholder="Model"
                        class="w-full"
                    />
                </UFormField>
                <UFormField label="Year">
                    <USelectMenu
                        v-model="year"
                        :items="years"
                        :disabled="!model"
                        :search-input="false"
                        placeholder="Year"
                        class="w-full"
                    />
                </UFormField>
            </div>
            <p class="text-sm text-muted">
                Not listed? NHTSA's file has no car recalls for it from 2015–2025.
                Check your VIN at <ULink
                    :to="NHTSA_RECALLS"
                    target="_blank"
                    class="underline"
                >nhtsa.gov/recalls</ULink>.
            </p>
            <p
                v-if="listError"
                class="text-sm text-error"
            >
                {{ listError }}
            </p>

            <UFormField label="Part number or what's wrong">
                <div class="flex gap-2">
                    <UInput
                        v-model="query"
                        :maxlength="200"
                        placeholder="17045-T5R-A00, or “engine stalls on the highway”"
                        class="flex-1"
                    />
                    <UButton
                        type="submit"
                        :loading="matching"
                        :disabled="!canSearch"
                    >
                        Find recalls
                    </UButton>
                </div>
            </UFormField>
        </form>

        <p class="mt-4 text-sm">
            <ULink
                to="/evals"
                class="underline"
            >How well does this work?</ULink>
        </p>

        <p
            v-if="matchError"
            class="mt-6 text-error"
        >
            {{ matchError }}
        </p>

        <section
            v-if="response"
            class="mt-8 space-y-4"
            aria-live="polite"
        >
            <p
                v-if="response.via === 'none'"
                class="rounded-md border border-default p-4"
            >
                No recall in our copy of NHTSA's data matched this. That doesn't mean your vehicle has no recall:
                this search can miss, and the data is from {{ dataDate }}.
                Check your VIN at <ULink
                    :to="NHTSA_RECALLS"
                    target="_blank"
                    class="underline"
                >nhtsa.gov/recalls</ULink>.
            </p>

            <article
                v-for="result in response.results"
                :key="result.campaign"
                class="space-y-3 rounded-md border border-default p-4"
            >
                <UAlert
                    v-if="result.doNotDrive"
                    color="error"
                    title="NHTSA: do not drive this vehicle until it's repaired."
                />
                <UAlert
                    v-if="result.parkOutside"
                    color="warning"
                    title="NHTSA: park it outside, away from buildings, until it's repaired."
                />

                <header class="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 class="font-semibold">
                        Recall {{ result.campaign }}
                    </h2>
                    <UBadge
                        :color="strengthColor(result)"
                        variant="subtle"
                    >
                        {{ MATCH_LABEL[result.strength] }}
                    </UBadge>
                </header>
                <p class="text-sm text-muted">
                    {{ result.components.join(" · ") }}
                    <template v-if="result.receivedDate">
                        · {{ formatDate(result.receivedDate) }}
                    </template>
                </p>
                <p>{{ stripOpening(result.summary) }}</p>
                <p v-if="result.consequence">
                    <span class="font-medium">Risk:</span> {{ result.consequence }}
                </p>
                <p v-if="result.remedy">
                    <span class="font-medium">Fix:</span> {{ result.remedy }}
                </p>
                <p
                    v-if="result.partNumbersRaw?.length"
                    class="text-sm text-muted"
                >
                    Part numbers in this recall: {{ result.partNumbersRaw.join("; ") }}
                </p>
            </article>

            <p class="text-sm text-muted">
                Data as of {{ dataDate }}. Confirm with your VIN at
                <ULink
                    :to="NHTSA_RECALLS"
                    target="_blank"
                    class="underline"
                >nhtsa.gov/recalls</ULink>.
            </p>
        </section>
    </main>
</template>
