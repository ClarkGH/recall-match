<script setup lang="ts">
import type { MatchResponse } from "#shared/types/match";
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
</script>

<template>
    <main class="mx-auto max-w-2xl px-5 py-10 sm:py-14">
        <h1 class="text-3xl font-semibold tracking-tight text-highlighted">
            Recall match
        </h1>
        <p class="mt-3 text-toned">
            Pick your car, then type a part number or describe what's wrong. You'll see the NHTSA safety recalls that match.
        </p>

        <form
            class="mt-8 space-y-5"
            @submit.prevent="search"
        >
            <div class="grid gap-4 sm:grid-cols-3">
                <UFormField label="Make">
                    <USelectMenu
                        v-model="make"
                        :items="makes"
                        placeholder="Make"
                        size="lg"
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
                        size="lg"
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
                        size="lg"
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
                <div class="flex flex-col gap-3 sm:flex-row">
                    <UInput
                        v-model="query"
                        :maxlength="200"
                        placeholder="17045-T5R-A00, or “engine stalls on the highway”"
                        size="lg"
                        class="flex-1"
                    />
                    <UButton
                        type="submit"
                        size="lg"
                        :loading="matching"
                        :disabled="!canSearch"
                        class="justify-center"
                    >
                        Find recalls
                    </UButton>
                </div>
            </UFormField>
        </form>

        <p class="mt-5 text-sm">
            <ULink
                to="/evals"
                class="underline"
            >How well does this work?</ULink>
        </p>

        <p
            v-if="matchError"
            class="mt-8 text-error"
        >
            {{ matchError }}
        </p>

        <section
            v-if="response"
            class="mt-10"
            aria-live="polite"
        >
            <p
                v-if="response.via === 'none'"
                class="border-2 border-inverted p-4 text-highlighted"
            >
                No recall in our copy of NHTSA's data matched this. That doesn't mean your vehicle has no recall:
                this search can miss, and the data is from {{ dataDate }}.
                Check your VIN at <ULink
                    :to="NHTSA_RECALLS"
                    target="_blank"
                    class="underline"
                >nhtsa.gov/recalls</ULink>.
            </p>

            <div
                v-if="response.results.length"
                class="divide-y divide-default border-y border-default"
            >
                <article
                    v-for="result in response.results"
                    :key="result.campaign"
                    class="space-y-4 py-7"
                >
                    <p
                        v-if="result.doNotDrive"
                        class="bg-(--ui-color-error-700) px-3 py-2 font-semibold text-white"
                    >
                        NHTSA: do not drive this vehicle until it's repaired.
                    </p>
                    <p
                        v-if="result.parkOutside"
                        class="bg-(--ui-color-warning-400) px-3 py-2 font-semibold text-black"
                    >
                        NHTSA: park it outside, away from buildings, until it's repaired.
                    </p>

                    <header>
                        <h2 class="text-xl font-semibold tabular-nums text-highlighted">
                            Recall {{ result.campaign }}
                        </h2>
                        <p
                            class="mt-1 text-sm"
                            :class="result.strength === 'possible' ? 'text-muted' : 'font-medium text-highlighted'"
                        >
                            {{ MATCH_LABEL[result.strength] }}
                        </p>
                        <p class="mt-1 text-sm text-muted">
                            {{ result.components.join("; ") }}
                            <template v-if="result.receivedDate">
                                · {{ formatDate(result.receivedDate) }}
                            </template>
                        </p>
                    </header>

                    <dl class="grid gap-x-6 gap-y-1 sm:grid-cols-[5rem_1fr] sm:gap-y-4">
                        <dt class="font-semibold text-highlighted">
                            Problem
                        </dt>
                        <dd class="max-sm:mb-3">
                            {{ stripOpening(result.summary) }}
                        </dd>
                        <template v-if="result.consequence">
                            <dt class="font-semibold text-highlighted">
                                Risk
                            </dt>
                            <dd class="max-sm:mb-3">
                                {{ result.consequence }}
                            </dd>
                        </template>
                        <template v-if="result.remedy">
                            <dt class="font-semibold text-highlighted">
                                Fix
                            </dt>
                            <dd>{{ result.remedy }}</dd>
                        </template>
                    </dl>

                    <p
                        v-if="result.partNumbersRaw?.length"
                        class="break-words text-sm text-muted"
                    >
                        Part numbers in this recall: {{ result.partNumbersRaw.join("; ") }}
                    </p>
                </article>
            </div>

            <p class="mt-6 text-sm text-muted">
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
