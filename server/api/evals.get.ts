import type { CampaignNames } from "#shared/types/eval";
import { parseRunFile } from "#shared/utils/eval-compare";
import type { ViewerData } from "#shared/utils/eval-view";

// A bad run file throws, which fails the prerender: better than a page missing a run.
export default defineEventHandler(async (): Promise<ViewerData> => {
    const storage = useStorage("assets:evals");
    const keys = (await storage.getKeys("runs")).filter((key) => key.endsWith(".json"));
    const runs = await Promise.all(keys.map(async (key) => {
        const file = key.split(":").pop()!;
        return { ...parseRunFile(await storage.getItem(key), file), file };
    }));
    const names = (await storage.getItem<CampaignNames>("campaigns.json"))?.campaigns ?? {};
    return { runs, names };
});
