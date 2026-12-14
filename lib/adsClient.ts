/**
 * Browser helpers for ÍléOtaku Ads: the advertiser dashboard's API calls and the card top-up.
 * Every number that matters (rates, budget, spend) is decided by the server.
 */
import { auth } from "./firebase";
import { authenticatedJson } from "./apiClient";
import { initializePaystackPayment, loadPaystackScript } from "./paystack";
import { adCheckout, topUpProblem, type AdCampaign, type AdCampaignInput, type AdDailyStats, type AdFunding } from "./adsConfig";

export interface CampaignReport {
  campaign: AdCampaign;
  daily: AdDailyStats[];
  funding: AdFunding[];
  delivery: string | null;
}

export async function listMyCampaigns(): Promise<AdCampaign[]> {
  return (await authenticatedJson<{ campaigns: AdCampaign[] }>("/api/ads/campaigns")).campaigns;
}

export async function createAdCampaign(campaign: AdCampaignInput): Promise<AdCampaign> {
  return (await authenticatedJson<{ campaign: AdCampaign }>("/api/ads/campaigns", { campaign })).campaign;
}

export async function getCampaignReport(id: string, days = 30): Promise<CampaignReport> {
  return authenticatedJson<CampaignReport>(`/api/ads/campaigns/${encodeURIComponent(id)}?days=${days}`);
}

export async function updateAdCampaign(id: string, campaign: AdCampaignInput): Promise<AdCampaign> {
  return (await authenticatedJson<{ campaign: AdCampaign }>(`/api/ads/campaigns/${encodeURIComponent(id)}`, { action: "update", campaign })).campaign;
}

export async function campaignAction(id: string, action: "submit" | "pause" | "resume" | "end"): Promise<AdCampaign> {
  return (await authenticatedJson<{ campaign: AdCampaign }>(`/api/ads/campaigns/${encodeURIComponent(id)}`, { action })).campaign;
}

/**
 * Pays `budgetKobo` (+ VAT) into a campaign by card. The charge is verified and the budget
 * credited by app/api/paystack/settle; nothing is credited from the browser.
 */
export async function fundCampaignWithCard(campaignId: string, budgetKobo: number): Promise<{ success: boolean; message?: string }> {
  const problem = topUpProblem(budgetKobo);
  if (problem) return { success: false, message: problem };
  const user = auth.currentUser;
  if (!user) return { success: false, message: "Please sign in to continue." };
  const { totalKobo } = adCheckout(budgetKobo);
  let reference: string;
  try {
    await loadPaystackScript();
    const result = await initializePaystackPayment(user.email ?? "", totalKobo / 100, "NGN", {
      type: "ad_funding", campaignId, budgetKobo, uid: user.uid,
    });
    reference = result.reference;
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Payment was cancelled." };
  }
  try {
    const res = await fetch("/api/paystack/settle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: await user.getIdToken(), reference }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) return { success: false, message: data.message ?? "Payment couldn't be verified. Contact support with reference " + reference };
    return { success: true };
  } catch {
    return { success: false, message: "Payment went through but confirming it failed. Contact support with reference " + reference };
  }
}

/* ------------------------------- Admin ---------------------------------- */

export async function adminListCampaigns(view: "review" | "all"): Promise<AdCampaign[]> {
  return (await authenticatedJson<{ campaigns: AdCampaign[] }>(`/api/admin/ads?view=${view}`)).campaigns;
}

export async function adminCampaignReport(id: string): Promise<CampaignReport> {
  return authenticatedJson<CampaignReport>(`/api/admin/ads?view=report&id=${encodeURIComponent(id)}`);
}

export interface AdMoneySummary { fundedKobo: number; spentKobo: number; refundedKobo: number; unspentKobo: number; campaigns: number; live: number }

export async function adminAdSummary(): Promise<AdMoneySummary> {
  return (await authenticatedJson<{ summary: AdMoneySummary }>("/api/admin/ads?view=summary")).summary;
}

export async function adminCampaignAction(
  id: string, action: "approve" | "reject" | "pause" | "credit" | "refund", extra: { note?: string; amountKobo?: number; reference?: string } = {},
): Promise<AdCampaign> {
  return (await authenticatedJson<{ campaign: AdCampaign }>("/api/admin/ads", { id, action, ...extra })).campaign;
}
