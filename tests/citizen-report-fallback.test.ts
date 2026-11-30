import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db, filterAndSortInMemoryReports, type CitizenReport } from "../lib/db";

const previousDatabaseUrl = process.env.DATABASE_URL;

function makeReportFixture(
  overrides: Partial<CitizenReport> & Pick<CitizenReport, "id" | "reporterId" | "createdAt">,
): CitizenReport {
  return {
    title: `Report ${overrides.id}`,
    description: "Test environmental discharge report",
    pollutionType: "Water Pollution",
    locationDescription: "Noyyal River Bank",
    latitude: 11.1085,
    longitude: 77.3411,
    status: "SUBMITTED",
    reporterName: `Reporter ${overrides.reporterId}`,
    reporterEmail: `${overrides.reporterId}@example.local`,
    updatedAt: overrides.createdAt,
    statusHistory: [
      {
        status: overrides.status ?? "SUBMITTED",
        updatedAt: overrides.createdAt,
        updatedBy: overrides.reporterId,
        notes: "Fixture created",
      },
    ],
    ...overrides,
  };
}

describe("CitizenReport in-memory fallback privacy and filtering", () => {
  const citizenA = "cit_test_a";
  const citizenB = "cit_test_b";
  const citizenEmpty = "cit_test_empty";
  let repA1Id = "";
  let repA2Id = "";
  let repB1Id = "";

  before(async () => {
    process.env.DATABASE_URL = "";

    const r1 = await db.citizenReport.create({
      data: {
        title: "Citizen A Older Dyeing Discharge",
        description: "Purple effluent seen near canal.",
        pollutionType: "Water Pollution",
        locationDescription: "Orathupalayam Bridge",
        latitude: 11.09,
        longitude: 77.41,
        reporterId: citizenA,
        reporterName: "Citizen A",
        reporterEmail: "cit_a@example.local",
      },
    });
    repA1Id = r1.id;

    await new Promise((resolve) => setTimeout(resolve, 15));

    const r2 = await db.citizenReport.create({
      data: {
        title: "Citizen B Smoke Plume",
        description: "Black smoke near boiler chimney.",
        pollutionType: "Air Pollution",
        locationDescription: "Avinashi Road",
        latitude: 11.12,
        longitude: 77.33,
        reporterId: citizenB,
        reporterName: "Citizen B",
        reporterEmail: "cit_b@example.local",
      },
    });
    repB1Id = r2.id;

    await new Promise((resolve) => setTimeout(resolve, 15));

    const r3 = await db.citizenReport.create({
      data: {
        title: "Citizen A Newer Foam Spill",
        description: "Heavy foam near culvert.",
        pollutionType: "Water Pollution",
        locationDescription: "Mangalam Road",
        latitude: 11.1,
        longitude: 77.32,
        reporterId: citizenA,
        reporterName: "Citizen A",
        reporterEmail: "cit_a@example.local",
      },
    });
    repA2Id = r3.id;

    await db.citizenReport.updateStatus({
      id: repA1Id,
      status: "RESOLVED",
      updatedBy: "Regulator",
      notes: "Verified ZLD stoppage",
    });

    await db.citizenReport.updateStatus({
      id: repB1Id,
      status: "UNDER_REVIEW",
      updatedBy: "Regulator",
      notes: "Inspecting unit",
    });
  });

  after(() => {
    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl;
    }
  });

  it("Citizen A receives only Citizen A's reports in newest-first order", async () => {
    const reports = await db.citizenReport.findMany({
      where: { reporterId: citizenA },
    });

    assert.equal(reports.length, 2);
    assert.ok(reports.every((r) => r.reporterId === citizenA));
    assert.deepEqual(
      reports.map((r) => r.id),
      [repA2Id, repA1Id],
    );
  });

  it("Citizen B receives only Citizen B's reports", async () => {
    const reports = await db.citizenReport.findMany({
      where: { reporterId: citizenB },
    });

    assert.equal(reports.length, 1);
    assert.equal(reports[0]?.id, repB1Id);
    assert.equal(reports[0]?.reporterId, citizenB);
  });

  it("A citizen with no reports receives an empty list", async () => {
    const reports = await db.citizenReport.findMany({
      where: { reporterId: citizenEmpty },
    });

    assert.deepEqual(reports, []);
  });

  it("Status filtering works across in-memory reports", async () => {
    const resolved = await db.citizenReport.findMany({
      where: { status: "RESOLVED" },
    });
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0]?.id, repA1Id);

    const underReview = await db.citizenReport.findMany({
      where: { status: "UNDER_REVIEW" },
    });
    assert.equal(underReview.length, 1);
    assert.equal(underReview[0]?.id, repB1Id);

    const rejected = await db.citizenReport.findMany({
      where: { status: "REJECTED" },
    });
    assert.deepEqual(rejected, []);
  });

  it("Combined reporterId and status filtering works", async () => {
    const aResolved = await db.citizenReport.findMany({
      where: { reporterId: citizenA, status: "RESOLVED" },
    });
    assert.equal(aResolved.length, 1);
    assert.equal(aResolved[0]?.id, repA1Id);

    const aSubmitted = await db.citizenReport.findMany({
      where: { reporterId: citizenA, status: "SUBMITTED" },
    });
    assert.equal(aSubmitted.length, 1);
    assert.equal(aSubmitted[0]?.id, repA2Id);

    const bResolved = await db.citizenReport.findMany({
      where: { reporterId: citizenB, status: "RESOLVED" },
    });
    assert.deepEqual(bResolved, []);
  });

  it("No-filter administrative listing retains all reports sorted newest-first", async () => {
    const allDefault = await db.citizenReport.findMany();
    assert.deepEqual(
      allDefault.map((r) => r.id),
      [repA2Id, repB1Id, repA1Id],
    );

    const allEmptyWhere = await db.citizenReport.findMany({ where: {} });
    assert.deepEqual(
      allEmptyWhere.map((r) => r.id),
      [repA2Id, repB1Id, repA1Id],
    );
  });

  it("Preserves descending default and ascending explicit sorting", async () => {
    const asc = await db.citizenReport.findMany({
      orderBy: { createdAt: "asc" },
    });
    assert.deepEqual(
      asc.map((r) => r.id),
      [repA1Id, repB1Id, repA2Id],
    );

    const fixtures = [
      makeReportFixture({ id: "f1", reporterId: "cit_1", createdAt: "2026-01-01T10:00:00.000Z" }),
      makeReportFixture({ id: "f3", reporterId: "cit_1", createdAt: "2026-01-03T10:00:00.000Z" }),
      makeReportFixture({ id: "f2", reporterId: "cit_2", createdAt: "2026-01-02T10:00:00.000Z" }),
    ];

    assert.deepEqual(
      filterAndSortInMemoryReports(fixtures).map((r) => r.id),
      ["f3", "f2", "f1"],
    );
    assert.deepEqual(
      filterAndSortInMemoryReports(fixtures, { orderBy: { createdAt: "asc" } }).map((r) => r.id),
      ["f1", "f2", "f3"],
    );
  });

  it("Fails safely rather than returning all reports on malformed or unsupported filters", async () => {
    await assert.rejects(
      () => db.citizenReport.findMany({ where: { reporterId: "" } }),
      /Invalid citizenReport filter/,
    );

    await assert.rejects(
      () => db.citizenReport.findMany({ where: { id: repA1Id } }),
      /Unsupported citizenReport filter field/,
    );

    await assert.rejects(
      () =>
        db.citizenReport.findMany({
          where: { reporterId: { in: [citizenA, citizenB] } } as unknown as Partial<CitizenReport>,
        }),
      /Invalid citizenReport filter/,
    );

    await assert.rejects(
      () =>
        db.citizenReport.findMany({
          where: null as unknown as Partial<CitizenReport>,
        }),
      /Invalid citizenReport filter/,
    );

    await assert.rejects(
      () =>
        db.citizenReport.findMany({
          where: { status: "UNKNOWN_STATUS" as CitizenReport["status"] },
        }),
      /Invalid citizenReport filter/,
    );

    await assert.rejects(
      () =>
        db.citizenReport.findMany({
          where: new Date() as unknown as Partial<CitizenReport>,
        }),
      /Invalid citizenReport filter/,
    );

    await assert.rejects(
      () =>
        db.citizenReport.findMany({
          where: [] as unknown as Partial<CitizenReport>,
        }),
      /Invalid citizenReport filter/,
    );

    await assert.rejects(
      () =>
        db.citizenReport.findMany({
          where: "invalid" as unknown as Partial<CitizenReport>,
        }),
      /Invalid citizenReport filter/,
    );
  });

  it("Accepts null-prototype plain objects as valid where filters", async () => {
    const nullProtoWhere = Object.assign(Object.create(null), {
      reporterId: citizenA,
    }) as Partial<CitizenReport>;

    const reports = await db.citizenReport.findMany({ where: nullProtoWhere });
    assert.equal(reports.length, 2);
    assert.ok(reports.every((r) => r.reporterId === citizenA));
  });
});

