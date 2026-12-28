import assert from "node:assert/strict";
import test from "node:test";
import { blankBillingSettings } from "../frontend/src/billingSettings.ts";
import { computeInvoiceChargeBreakdown } from "../frontend/src/invoicing.ts";
import { calculateMachineLifecycle } from "../frontend/src/machineLifecycle.ts";
import {
  groupMarginByCustomer,
  groupMarginByMachine,
  groupMarginByMaterialType,
} from "../frontend/src/reporting.ts";

const settings = { ...blankBillingSettings(), materialMarkupPercent: 0 };

const makeJob = (overrides = {}) => ({
  id: "job",
  name: "Job",
  jobNumber: "JOB-0001",
  status: "Completed",
  machineType: "Printer",
  customer: "Customer",
  estTimeMinutes: 60,
  createdAt: "2026-01-10T10:00:00.000Z",
  materials: [],
  cost: {
    jobId: "job",
    materialCost: 0,
    electricityCost: 20,
    labourCost: 30,
    overheadCost: 10,
    totalCost: 60,
    customerCharge: 100,
  },
  ...overrides,
});

test("report breakdowns reconcile to the filtered costed jobs", () => {
  const filteredJobs = [
    makeJob({ id: "one", machineType: "Laser", customer: "A" }),
    makeJob({
      id: "two",
      machineType: "Printer",
      customer: "B",
      cost: {
        jobId: "two",
        materialCost: 0,
        electricityCost: 10,
        labourCost: 10,
        overheadCost: 5,
        totalCost: 25,
        customerCharge: 40,
      },
    }),
  ];
  const byMachine = groupMarginByMachine(filteredJobs, settings);
  const byCustomer = groupMarginByCustomer(filteredJobs, settings);
  const byMaterial = groupMarginByMaterialType(filteredJobs, settings);
  const expectedRevenue = filteredJobs.reduce(
    (sum, job) => sum + computeInvoiceChargeBreakdown(job, settings).customerCharge,
    0,
  );
  const expectedMargin = filteredJobs.reduce(
    (sum, job) => sum + computeInvoiceChargeBreakdown(job, settings).customerCharge - Number(job.cost.totalCost),
    0,
  );

  assert.equal(byMachine.reduce((sum, row) => sum + row.revenue, 0), expectedRevenue);
  assert.equal(byMachine.reduce((sum, row) => sum + row.margin, 0), expectedMargin);
  assert.equal(byCustomer.reduce((sum, row) => sum + row.revenue, 0), expectedRevenue);
  assert.equal(byCustomer.reduce((sum, row) => sum + row.margin, 0), expectedMargin);
  assert.equal(byMaterial.reduce((sum, row) => sum + row.allocatedRevenue, 0), expectedRevenue);
  assert.equal(byMaterial.reduce((sum, row) => sum + row.allocatedMargin, 0), expectedMargin);
});

test("machine lifecycle suppresses projections beyond a useful horizon", () => {
  const result = calculateMachineLifecycle(
    "Printer",
    "2000-01-01",
    100000,
    [],
    0.01,
    new Date("2026-01-01T00:00:00.000Z"),
  );

  assert.equal(result.replacementDate, null);
  assert.equal(Number.isFinite(result.hoursPerDay), true);
});

test("machine lifecycle still returns a reasonable replacement date", () => {
  const result = calculateMachineLifecycle(
    "Printer",
    "2025-01-01",
    5000,
    [makeJob({ machineRunTimeMinutes: 60, status: "Completed" })],
    99,
    new Date("2026-01-01T00:00:00.000Z"),
  );

  assert.ok(result.replacementDate instanceof Date);
  assert.ok(result.replacementDate.getUTCFullYear() > 2026);
  assert.ok(result.replacementDate.getUTCFullYear() <= 2076);
});
