export interface IndustrialAreaDisplayMetadata {
  name: string;
  location: string;
  landuse: string | null;
  industrialType: string | null;
  source: string;
  sourceType: string;
  attribution: string | null;
  license: string | null;
  attributionUrl: string | null;
  provenanceNote: string | null;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const escaped: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return escaped[character];
  });
}

/** Resolve popup labels from the loaded feature/collection metadata without source defaults. */
export function getIndustrialAreaDisplayMetadata(
  feature: any,
  collection?: any,
): IndustrialAreaDisplayMetadata {
  const properties = feature?.properties ?? {};
  const source = properties.source ?? collection?.source ?? "Source not established";
  const sourceType =
    properties.sourceType ?? collection?.sourceType ?? "UNAVAILABLE";
  const landuse = properties.landuse ?? null;

  return {
    name: properties.name ?? "Industrial-area feature",
    location: properties.location ?? "Location metadata unavailable",
    landuse: typeof landuse === "string" && landuse.length > 0 ? landuse : null,
    industrialType:
      typeof properties.industrial_type === "string" && properties.industrial_type.length > 0
        ? properties.industrial_type
        : null,
    source,
    sourceType,
    attribution: properties.attribution ?? collection?.attribution ?? null,
    license: properties.license ?? collection?.license ?? null,
    attributionUrl: properties.attributionUrl ?? collection?.attributionUrl ?? null,
    provenanceNote:
      properties.provenanceNote ??
      (sourceType === "SIMULATED_DEMONSTRATION"
        ? "Demonstration geometry only; not an authoritative industrial boundary."
        : null),
  };
}

/** Build the exact HTML used by the Leaflet popup, escaping source-controlled metadata. */
export function buildIndustrialAreaPopupContent(metadata: IndustrialAreaDisplayMetadata): string {
  const name = escapeHtml(metadata.name);
  const location = escapeHtml(metadata.location);
  const landuse = escapeHtml(metadata.landuse ?? "Unavailable");
  const industrialType = escapeHtml(metadata.industrialType ?? "Unavailable");
  const source = escapeHtml(metadata.source);
  const sourceType = escapeHtml(metadata.sourceType);
  const attribution = metadata.attribution ? escapeHtml(metadata.attribution) : null;
  const license = metadata.license ? escapeHtml(metadata.license) : null;
  let attributionLink = "";
  if (metadata.attributionUrl) {
    try {
      const url = new URL(metadata.attributionUrl);
      if (url.protocol === "https:") {
        attributionLink = ` · <a href="${escapeHtml(url.toString())}" target="_blank" rel="noopener noreferrer">${escapeHtml(url.hostname)}</a>`;
      }
    } catch {
      // Invalid source URLs are not rendered as links.
    }
  }
  const note = metadata.provenanceNote
    ? `<div style="margin-top: 6px;">${escapeHtml(metadata.provenanceNote)}</div>`
    : "";

  return `
      <div style="font-family: 'IBM Plex Sans', sans-serif; padding: 4px; min-width: 180px;">
        <h4 style="margin: 0 0 6px; font-family: 'Fraunces', serif; color: #78350f; font-size: 15px;">${name}</h4>
        <div style="font-size: 12px; line-height: 1.5; color: #4b5850;">
          <div><strong>Location:</strong> ${location}</div>
          <div><strong>Mapped land use:</strong> ${landuse}</div>
          <div><strong>Industrial type:</strong> ${industrialType}</div>
          <div><strong>Data class:</strong> ${sourceType}</div>
          ${note}
        </div>
        <div style="font-size: 11px; color: #6b7280; margin-top: 8px; border-top: 1px solid #e5e7eb; padding-top: 4px;">
          Source: ${source}
          ${attribution ? `<div>${attribution}${attributionLink}</div>` : ""}
          ${license ? `<div>License: ${license}</div>` : ""}
        </div>
      </div>
    `;
}
