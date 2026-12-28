import { BambuDashboardPayload, BillingAuditLog, BillingSettings, Customer, EstimateTemplate, IssueReportRequest, IssueReportResponse, IssueReportStatus, Job, MakerWorldImportResult, MakerWorldJobDraft, MakerWorldMetadata, MakerWorldPrintProfile, Material, MaterialPurchase, Supplier } from "./types";

const csvHeader = "jobNumber,name,customer,machineType,machineRunTimeMinutes,labourTimeMinutes,status\n";
const materialsCsvHeader = "name,type,unit,costPerUnit,stockLevel,reorderThreshold,color\n";
const makerWorldEnv = (import.meta as unknown as { env?: Record<string, string> }).env || {};
const makerWorldMockEnabled = String(makerWorldEnv.VITE_MAKERWORLD_MOCK || "").trim() === "1";
const makerWorldQuerySuffix = makerWorldMockEnabled ? "?mock=1" : "";
const normalizeMakerWorldUrl = (value: string) => {
  const input = String(value || "").trim();
  const anchorHref = new DOMParser().parseFromString(input, "text/html").querySelector("a[href]")?.getAttribute("href");
  return String(anchorHref || input).trim();
};

const api = {
  async getJobs(): Promise<Job[]> {
    const res = await fetch("/api/jobs");
    if (!res.ok) throw new Error("Failed to load jobs");
    return res.json();
  },
  async createJob(payload: Partial<Job>) {
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error || `Failed to create job (${res.status})`);
    }
    return res.json();
  },
  async lookupModelTitle(url: string): Promise<{ title: string; url: string; source: string }> {
    const res = await fetch("/api/models/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: normalizeMakerWorldUrl(url) }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `Could not read model page (${res.status})`);
    return body;
  },
  async getModelPreviewImage(url: string): Promise<{ imageUrl: string | null }> {
    const res = await fetch("/api/models/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: normalizeMakerWorldUrl(url) }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `Could not read model image (${res.status})`);
    return body;
  },
  async refreshJobSourceImage(id: string): Promise<{ imageUrl: string | null }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(`/api/jobs/${id}/source-image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
        signal: controller.signal,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || `Could not load source image (${res.status})`);
      return body;
    } finally {
      clearTimeout(timer);
    }
  },
  async updateJob(id: string, payload: Partial<Job>) {
    const res = await fetch(`/api/jobs/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to update job");
    return res.json();
  },
  async deleteJob(id: string) {
    const res = await fetch(`/api/jobs/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete job");
  },
  async getMaterials(): Promise<Material[]> {
    const res = await fetch("/api/materials");
    if (!res.ok) throw new Error("Failed to load materials");
    return res.json();
  },
  async seedMaterials() {
    const res = await fetch("/api/materials/seed", { method: "POST" });
    if (!res.ok) throw new Error("Failed to seed materials");
    return res.json();
  },
  async getCustomers(): Promise<Customer[]> {
    const res = await fetch("/api/customers");
    if (!res.ok) throw new Error("Failed to load customers");
    return res.json();
  },
  async getSuppliers(): Promise<Supplier[]> {
    const res = await fetch("/api/suppliers");
    if (!res.ok) throw new Error("Failed to load suppliers");
    return res.json();
  },
  async createSupplier(payload: Partial<Supplier>) {
    const res = await fetch("/api/suppliers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to create supplier");
    return res.json();
  },
  async updateSupplier(id: string, payload: Partial<Supplier>) {
    const res = await fetch(`/api/suppliers/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to update supplier");
    return res.json();
  },
  async deleteSupplier(id: string) {
    const res = await fetch(`/api/suppliers/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete supplier");
  },
  async getSupplierPurchases(id: string): Promise<MaterialPurchase[]> {
    const res = await fetch(`/api/suppliers/${id}/purchases`);
    if (!res.ok) throw new Error("Failed to load supplier purchases");
    return res.json();
  },
  async createSupplierPurchase(id: string, payload: Partial<MaterialPurchase>) {
    const res = await fetch(`/api/suppliers/${id}/purchases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to create purchase record");
    return res.json();
  },
  async createCustomer(payload: Partial<Customer> & { jobId?: string }) {
    const res = await fetch("/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Failed to create customer");
    return res.json();
  },
  async updateCustomer(id: string, payload: Partial<Customer>) {
    const res = await fetch(`/api/customers/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Failed to update customer");
    return res.json();
  },
  async deleteCustomer(id: string) {
    const res = await fetch(`/api/customers/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to archive customer");
  },
  async getCustomerOrders(id: string): Promise<{ customer: Customer; jobs: Job[] }> {
    const res = await fetch(`/api/customers/${id}/orders`);
    if (!res.ok) throw new Error("Failed to load customer orders");
    return res.json();
  },
  async createMaterial(payload: Partial<Material>) {
    const res = await fetch("/api/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to create material");
    return res.json();
  },
  async updateMaterial(id: string, payload: Partial<Material>) {
    const res = await fetch(`/api/materials/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to update material");
    return res.json();
  },
  async getBillingSettings(): Promise<BillingSettings | null> {
    const res = await fetch("/api/billing-settings");
    if (!res.ok) throw new Error("Failed to load billing settings");
    return res.json();
  },
  async saveBillingSettings(payload: BillingSettings) {
    const res = await fetch("/api/billing-settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to save billing settings");
    return res.json();
  },
  async exportJobsCsv(jobs: Job[]) {
    const rows = jobs.map((job) => [
      job.jobNumber || "",
      job.name,
      job.customer || "",
      job.machineType,
      String(job.machineRunTimeMinutes ?? job.estTimeMinutes ?? 0),
      String(job.labourTimeMinutes ?? job.estTimeMinutes ?? 0),
      job.status,
    ].join(","));
    return `${csvHeader}${rows.join("\n")}`;
  },
  async exportMaterialsCsv(materials: Material[]) {
    const rows = materials.map((material) => [material.name, material.type, material.unit, String(material.costPerUnit), String(material.stockLevel), String(material.reorderThreshold), material.color || ""].join(","));
    return `${materialsCsvHeader}${rows.join("\n")}`;
  },
  async importMaterialsCsv(payload: { materials: Partial<Material>[] }) {
    const res = await fetch("/api/materials/import-csv", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to import materials CSV");
    return res.json();
  },
  async importBackup(payload: { jobs: Job[]; materials: Material[] }) {
    const res = await fetch("/api/admin/backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to restore backup");
    return res.json();
  },
  async exportFullBackup() {
    const res = await fetch("/api/admin/backup/full");
    if (!res.ok) throw new Error("Failed to export full backup");
    return res.json();
  },
  async importFullBackup(payload: Record<string, unknown>) {
    const res = await fetch("/api/admin/backup/full", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errorPayload = await res.json().catch(() => null);
      throw new Error(String(errorPayload?.error || "Failed to restore full backup"));
    }
    return res.json();
  },
  async exportCustomersBackup() {
    const res = await fetch("/api/admin/backup/customers");
    if (!res.ok) throw new Error("Failed to export customers backup");
    return res.json();
  },
  async importCustomersBackup(payload: Record<string, unknown>) {
    const res = await fetch("/api/admin/backup/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to restore customers backup");
    return res.json();
  },
  async exportSuppliersBackup() {
    const res = await fetch("/api/admin/backup/suppliers");
    if (!res.ok) throw new Error("Failed to export suppliers backup");
    return res.json();
  },
  async importSuppliersBackup(payload: Record<string, unknown>) {
    const res = await fetch("/api/admin/backup/suppliers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to restore suppliers backup");
    return res.json();
  },
  async exportMachinesBackup() {
    const res = await fetch("/api/admin/backup/machines");
    if (!res.ok) throw new Error("Failed to export machines backup");
    return res.json();
  },
  async importMachinesBackup(payload: Record<string, unknown>) {
    const res = await fetch("/api/admin/backup/machines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to restore machines backup");
    return res.json();
  },
  async exportBillingBackup() {
    const res = await fetch("/api/admin/backup/billing");
    if (!res.ok) throw new Error("Failed to export billing backup");
    return res.json();
  },
  async importBillingBackup(payload: Record<string, unknown>) {
    const res = await fetch("/api/admin/backup/billing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errorPayload = await res.json().catch(() => null);
      throw new Error(String(errorPayload?.error || "Failed to restore billing backup"));
    }
    return res.json();
  },
  async calculateCost(id: string, payload: Record<string, unknown>) {
    const res = await fetch(`/api/jobs/${id}/calculate-cost`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to calculate cost");
    return res.json();
  },
  async uploadJobFile(id: string, file: File) {
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch(`/api/jobs/${id}/upload`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      throw new Error(String(payload?.error || "Failed to upload file"));
    }
    return res.json();
  },
  async getBambuDashboard(): Promise<BambuDashboardPayload> {
    const res = await fetch("/api/bambu/dashboard");
    if (!res.ok) throw new Error("Failed to load Bambu dashboard");
    return res.json();
  },
  async ingestBambuStatus(payload: Record<string, unknown>) {
    const res = await fetch("/api/bambu/ingest/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to ingest Bambu status");
    return res.json();
  },
  async ingestBambuEvent(payload: Record<string, unknown>) {
    const res = await fetch("/api/bambu/ingest/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to ingest Bambu event");
    return res.json();
  },
  async simulateBambuTick(payload?: Record<string, unknown>) {
    const res = await fetch("/api/bambu/simulate/tick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
    if (!res.ok) throw new Error("Failed to generate Bambu simulation tick");
    return res.json();
  },
  async importMakerWorldV2(url: string): Promise<MakerWorldImportResult> {
    const res = await fetch("/api/makerworld/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: normalizeMakerWorldUrl(url) }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `MakerWorld import failed (${res.status})`);
    return body;
  },
  async importMakerWorldMetadata(url: string): Promise<MakerWorldMetadata> {
    const rawUrl = normalizeMakerWorldUrl(url);
    const res = await fetch(`/api/makerworld/metadata${makerWorldQuerySuffix}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: rawUrl }),
    });
    if (!res.ok) throw new Error("Failed to import MakerWorld metadata");
    return res.json();
  },
  async autofillMakerWorldJob(url: string): Promise<{ metadata: MakerWorldMetadata; jobDraft: MakerWorldJobDraft }> {
    const rawUrl = normalizeMakerWorldUrl(url);
    const res = await fetch(`/api/makerworld/autofill${makerWorldQuerySuffix}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: rawUrl }),
    });
    if (!res.ok) throw new Error("Failed to import MakerWorld job autofill");
    return res.json();
  },
  async importMakerWorldPrintProfile(url: string): Promise<{ metadata: MakerWorldMetadata; profile: MakerWorldPrintProfile }> {
    const rawUrl = normalizeMakerWorldUrl(url);
    const res = await fetch(`/api/makerworld/print-profile${makerWorldQuerySuffix}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: rawUrl }),
    });
    if (!res.ok) throw new Error("Failed to import MakerWorld print profile");
    return res.json();
  },
  async getEstimateTemplates(): Promise<EstimateTemplate[]> {
    const res = await fetch("/api/estimates/templates");
    if (!res.ok) throw new Error("Failed to load estimate templates");
    return res.json();
  },
  async createEstimateTemplate(payload: Partial<EstimateTemplate>): Promise<EstimateTemplate> {
    const res = await fetch("/api/estimates/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to create estimate template");
    return res.json();
  },
  async updateEstimateTemplate(id: string, payload: Partial<EstimateTemplate>): Promise<EstimateTemplate> {
    const res = await fetch(`/api/estimates/templates/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Failed to update estimate template");
    return res.json();
  },
  async deleteEstimateTemplate(id: string): Promise<void> {
    const res = await fetch(`/api/estimates/templates/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete estimate template");
  },
  async getBillingAuditLogs(limit = 100): Promise<BillingAuditLog[]> {
    const res = await fetch(`/api/billing-audit?limit=${limit}`);
    if (!res.ok) throw new Error("Failed to load billing audit logs");
    return res.json();
  },
  async getIssueReportStatus(): Promise<IssueReportStatus> {
    const res = await fetch("/api/issues/status");
    if (!res.ok) throw new Error("Failed to check GitHub issue reporting status");
    return res.json();
  },
  async createIssue(payload: IssueReportRequest): Promise<IssueReportResponse> {
    const res = await fetch("/api/issues", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errorPayload = await res.json().catch(() => null);
      throw new Error(String(errorPayload?.error || "Failed to create GitHub issue"));
    }
    return res.json();
  },
};

export default api;
