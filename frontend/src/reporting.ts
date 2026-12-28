import { computeInvoiceChargeBreakdown } from "./invoicing";
import type { BillingSettings, Job } from "./types";

export interface MarginGroup {
  label: string;
  jobs: number;
  revenue: number;
  base: number;
  margin: number;
  marginPercent: number;
}

export interface MaterialMarginGroup {
  label: string;
  jobs: number;
  allocatedRevenue: number;
  allocatedBase: number;
  allocatedMargin: number;
  marginPercent: number;
}

const jobAmounts = (job: Job, billingSettings: BillingSettings) => ({
  revenue: Number(computeInvoiceChargeBreakdown(job, billingSettings).customerCharge || 0),
  base: Number(job.cost?.totalCost || 0),
});

const groupJobs = (
  jobs: Job[],
  billingSettings: BillingSettings,
  labelForJob: (job: Job) => string,
): MarginGroup[] => {
  const grouped = new Map<string, Omit<MarginGroup, "label" | "marginPercent">>();
  jobs.forEach((job) => {
    const label = labelForJob(job);
    const { revenue, base } = jobAmounts(job, billingSettings);
    const current = grouped.get(label) || { jobs: 0, revenue: 0, base: 0, margin: 0 };
    current.jobs += 1;
    current.revenue += revenue;
    current.base += base;
    current.margin += revenue - base;
    grouped.set(label, current);
  });
  return Array.from(grouped.entries())
    .map(([label, metrics]) => ({
      label,
      ...metrics,
      marginPercent: metrics.revenue > 0 ? (metrics.margin / metrics.revenue) * 100 : 0,
    }))
    .sort((left, right) => right.margin - left.margin);
};

export const groupMarginByMachine = (jobs: Job[], billingSettings: BillingSettings) =>
  groupJobs(jobs, billingSettings, (job) => String(job.machineType || "Other"));

export const groupMarginByCustomer = (jobs: Job[], billingSettings: BillingSettings) =>
  groupJobs(jobs, billingSettings, (job) => String(job.customer || "Walk-in customer"));

export const groupMarginByMaterialType = (jobs: Job[], billingSettings: BillingSettings): MaterialMarginGroup[] => {
  const grouped = new Map<string, Omit<MaterialMarginGroup, "label" | "marginPercent">>();
  jobs.forEach((job) => {
    const { revenue, base } = jobAmounts(job, billingSettings);
    const margin = revenue - base;
    const materialLines = (job.materials || []).map((entry) => ({
      type: String(entry.material?.type || "Other"),
      lineBase: Number(entry.usageQuantity || 0) * Number(entry.usageUnitCost || 0),
    }));
    const totalMaterialBase = materialLines.reduce((sum, line) => sum + line.lineBase, 0);

    if (!materialLines.length || totalMaterialBase <= 0) {
      const fallback = grouped.get("Unspecified") || { jobs: 0, allocatedRevenue: 0, allocatedBase: 0, allocatedMargin: 0 };
      fallback.jobs += 1;
      fallback.allocatedRevenue += revenue;
      fallback.allocatedBase += base;
      fallback.allocatedMargin += margin;
      grouped.set("Unspecified", fallback);
      return;
    }

    materialLines.forEach((line) => {
      const share = line.lineBase / totalMaterialBase;
      const current = grouped.get(line.type) || { jobs: 0, allocatedRevenue: 0, allocatedBase: 0, allocatedMargin: 0 };
      current.jobs += 1;
      current.allocatedRevenue += revenue * share;
      current.allocatedBase += base * share;
      current.allocatedMargin += margin * share;
      grouped.set(line.type, current);
    });
  });
  return Array.from(grouped.entries())
    .map(([label, metrics]) => ({
      label,
      ...metrics,
      marginPercent: metrics.allocatedRevenue > 0 ? (metrics.allocatedMargin / metrics.allocatedRevenue) * 100 : 0,
    }))
    .sort((left, right) => right.allocatedMargin - left.allocatedMargin);
};
