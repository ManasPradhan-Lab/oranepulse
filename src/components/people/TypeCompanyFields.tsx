"use client";
// Type dropdown on a resource; when it is Contractor, the Contractor Company dropdown appears (both from Masters).
import { useState } from "react";
import { MasterSelect } from "@/components/masters/MasterSelect";

type P = { types: string[]; companies: string[]; type: string | null; company: string | null; contractor: string };

export function TypeCompanyFields({ types, companies, type, company, contractor }: P) {
  const [t, setT] = useState(type ?? "");
  return (
    <>
      <label>Type <MasterSelect name="resourceType" options={types} current={type} blank="Not set" onChange={(e) => setT(e.target.value)} /></label>
      {t === contractor && (
        <label>Contractor Company *
          <MasterSelect name="contractorCompany" options={companies} current={company} blank="Pick a company" required />
          {!companies.length && <span className="muted small">Add companies in Admin › Masters › Contractor Companies.</span>}
        </label>
      )}
    </>
  );
}
