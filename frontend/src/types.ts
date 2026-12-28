export interface Material {
  id: string;
  name: string;
  type: string;
  unit: string;
  color?: string;
  costPerUnit: number;
  stockLevel: number;
  reorderThreshold: number;
  jobs?: JobMaterial[];
}

export interface JobMaterial {
  id?: string;
  jobId?: string;
  materialId: string;
  material?: Material;
  usageQuantity: number;
  usageUnit: string;
  usageUnitCost: number;
}

export interface MachineElectricitySetting {
  name: string;
  wattage: number;
  purchaseDate?: string;
  depreciationCost?: number;
  replacementRunHours?: number;
  manualRunHours?: number;
}

export interface MaterialTypeMarkupSetting {
  percent: number;
}

export interface BillingSettings {
  id?: string;
  businessName?: string;
  businessLogoUrl?: string;
  businessAddress?: string;
  businessEmail?: string;
  businessPhone?: string;
  businessWebsite?: string;
  adminBackgroundColor?: string;
  adminTextColor?: string;
  siteInputColor?: string;
  siteAccentColor?: string;
  siteAccentTextColor?: string;
  materialMarkupPercent: number;
  materialMarkupAmount: number;
  electricityMarkupPercent: number;
  electricityMarkupAmount: number;
  labourMarkupPercent: number;
  labourMarkupAmount: number;
  overheadMarkupPercent: number;
  overheadMarkupAmount: number;
  materialTypeMarkups?: Record<string, MaterialTypeMarkupSetting>;
  electricityCostPerKwh: number;
  depreciationCost: number;
  depreciationHours: number;
  depreciationMarkupPercent: number;
  quoteRoundingIncrement: number;
  labourRate: number;
  workshopHourlyRate: number;
  minimumCharge: number;
  setupFee: number;
  rushFeePercent: number;
  wasteFactorPercent: number;
  deliveryAmount: number;
  vatPercent: number;
  depositPercent: number;
  paymentTermsDays: number;
  overheadPercent: number;
  machineElectricitySettings: Record<string, MachineElectricitySetting>;
}

export interface Customer {
  id: string;
  name: string;
  companyName?: string;
  archivedAt?: string | null;
  address?: string;
  email?: string;
  phone?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface JobCost {
  id: string;
  jobId: string;
  materialCost: number;
  electricityCost: number;
  labourCost: number;
  overheadCost: number;
  totalCost: number;
  customerCharge: number;
}

export interface Job {
  id: string;
  jobNumber?: string;
  name: string;
  customer?: string | null;
  sourceUrl?: string;
  sourceImageUrl?: string;
  sourceImageForUrl?: string;
  sourceImageCheckedAt?: string | null;
  filePath?: string | null;
  machineType: string;
  estTimeMinutes: number;
  machineRunTimeMinutes?: number;
  setupTimeMinutes?: number;
  postProcessingMinutes?: number;
  labourTimeMinutes?: number;
  itemCount?: number;
  dueDate?: string | null;
  queuePosition?: number;
  qaChecklist?: string[];
  qaPassed?: boolean;
  reworkCost?: number;
  reworkNotes?: string;
  setupFee?: number;
  deliveryCharge?: number;
  failureReason?: string;
  failureWasteGrams?: number;
  failureCost?: number;
  isRush?: boolean;
  isSetupFee?: boolean;
  isDelivery?: boolean;
  paymentStatus?: string;
  depositPaidAmount?: number;
  status: string;
  materials?: JobMaterial[];
  cost?: JobCost | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface Supplier {
  id: string;
  name: string;
  websiteUrl?: string;
  contactEmail?: string;
  contactPhone?: string;
  notes?: string;
  purchases?: MaterialPurchase[];
  createdAt?: string;
  updatedAt?: string;
}

export interface MaterialPurchase {
  id: string;
  supplierId: string;
  materialName: string;
  quantityKg: number;
  totalCost: number;
  purchasedAt: string;
  notes?: string;
  createdAt?: string;
}

export interface BambuDevice {
  id: string;
  name: string;
  serial: string;
  ipAddress?: string;
  isOnline: boolean;
  lastSeenAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface BambuMachineStatus {
  id: string;
  deviceId: string;
  jobId?: string | null;
  nozzleTempC: number;
  bedTempC: number;
  chamberTempC: number;
  progressPct: number;
  amsSummary?: string;
  errorCode?: string;
  errorMessage?: string;
  reportedAt?: string;
  device?: BambuDevice;
  job?: Job;
}

export interface BambuEvent {
  id: string;
  deviceId: string;
  jobId?: string | null;
  eventType: string;
  payload?: string;
  createdAt?: string;
  device?: BambuDevice;
  job?: Job;
}

export interface BambuSpoolInventory {
  id: string;
  deviceId: string;
  slotName: string;
  materialName: string;
  color?: string;
  remainingGrams: number;
  updatedAt?: string;
  device?: BambuDevice;
}

export interface BambuMaintenancePrediction {
  id: string;
  deviceId: string;
  component: string;
  currentHours: number;
  intervalHours: number;
  predictedDueHours: number;
  riskLevel: string;
  updatedAt?: string;
  device?: BambuDevice;
}

export interface BambuFailureLog {
  id: string;
  deviceId: string;
  jobId?: string | null;
  errorCode?: string;
  message: string;
  severity: string;
  isResolved: boolean;
  createdAt?: string;
  resolvedAt?: string | null;
  device?: BambuDevice;
  job?: Job;
}

export interface BambuDashboardPayload {
  devices: BambuDevice[];
  latestStatuses: BambuMachineStatus[];
  openFailures: BambuFailureLog[];
  maintenance: BambuMaintenancePrediction[];
  events: BambuEvent[];
  spools: BambuSpoolInventory[];
}

export interface MakerWorldMetadata {
  url: string;
  title: string;
  description: string;
  previewImageUrl: string;
  tags: string[];
  estimatedMinutes: number;
  estimatedMaterialGrams: number;
}

export interface MakerWorldImportResult {
  title: string;
  modelUrl: string;
  creatorName: string | null;
  previewImageUrl: string | null;
  printMinutes: number | null;
  printHours: number | null;
  printRemainderMinutes: number | null;
  filamentGrams: number | null;
  filamentTypes: string[];
  filamentColours: string[];
  filaments: Array<{ type: string; colour: string; grams: number | null }>;
  profileName: string | null;
  source: { endpoint: string; fields: Record<string, string> };
  missing: string[];
}

export interface MakerWorldJobDraft {
  name: string;
  machineType: string;
  machineRunTimeMinutes: number;
  labourTimeMinutes: number;
  status: string;
  notes: string;
  sourceUrl: string;
  suggestedMaterialGrams: number;
  tags: string[];
  previewImageUrl: string;
}

export interface MakerWorldPrintProfile {
  profileName: string;
  layerHeightMm: number;
  nozzleTempC: number;
  bedTempC: number;
  speedMmPerSec: number;
  infillPercent: number;
  estimatedMinutes: number;
  estimatedMaterialGrams: number;
}

export interface IssueReportRequest {
  requestType: "Bug" | "Feature Request" | "Integration Request" | "Improvement Suggestion";
  priority: "P1 Critical" | "P1 High" | "P2 Medium" | "P3 Low" | "Integrations";
  title: string;
  details: string;
  browser: string;
}

export interface IssueReportResponse {
  number: number;
  url: string;
}

export interface IssueReportStatus {
  configured: boolean;
  repository: string | null;
}

export interface BillingAuditFieldChange {
  field: string;
  before: string;
  after: string;
}

export interface BillingAuditLog {
  id: string;
  entityType: "billing-settings" | "job";
  entityId?: string;
  action: string;
  summary: string;
  fieldChanges: BillingAuditFieldChange[];
  createdAt: string;
}

export interface EstimateTemplate {
  id: string;
  name: string;
  sourceUrl?: string;
  machineType: string;
  machineRunTimeMinutes: number;
  setupTimeMinutes: number;
  postProcessingMinutes: number;
  labourTimeMinutes: number;
  suggestedMaterialGrams: number;
  notes?: string;
  lastEstimatedBaseCost: number;
  lastEstimatedCharge: number;
  lastUsedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}
