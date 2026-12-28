// Which campaigns advertise which products. Used by the go-live checklist on a draft.
const PAUSED_BY = [null, "product", "adGroup", "campaign"];

/**
 * One row per product and campaign, for campaigns that have not ended. `pausedBy` is null while the
 * campaign, an ad group, and the product in it are all running. `productId` is null when Amazon did not name the product.
 */
export function advertisedProducts({ campaigns, adGroups, ads }) {
  const campaignById = new Map(campaigns.filter((campaign) => !campaign.ended).map((campaign) => [campaign.id, campaign]));
  const groupById = new Map(adGroups.map((group) => [group.id, group]));
  const rows = new Map();
  for (const { asin: productId, adGroupId, campaignId, state } of ads) {
    // Amazon lists only running and paused ones, so what is absent was archived.
    const group = groupById.get(adGroupId);
    const campaign = group && campaignById.get(campaignId || group.campaignId);
    if (!campaign) continue;
    const pausedBy = campaign.state === "PAUSED" ? "campaign" : group.state === "PAUSED" ? "adGroup" : state === "PAUSED" ? "product" : null;
    const key = `${campaign.id} ${productId}`;
    const known = rows.get(key);
    // A product can be in several ad groups. One that runs is enough.
    if (!known || PAUSED_BY.indexOf(pausedBy) < PAUSED_BY.indexOf(known.pausedBy)) rows.set(key, { productId, campaignId: campaign.id, campaignName: campaign.name, pausedBy });
  }
  return [...rows.values()];
}
