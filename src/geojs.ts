export interface LocationEstimate {
  countryCode: string;
  cityCenter?: {
    latitude: number;
    longitude: number;
    reportedCity: string;
    accuracyKm: number;
  };
}

export interface LocationProvider {
  locate(): Promise<LocationEstimate>;
}

const endpoint = "https://get.geojs.io/v1/ip/geo.json";

function numeric(value: unknown): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
}

export function parseGeoJS(value: unknown): LocationEstimate {
  if (!value || typeof value !== "object")
    throw new Error("GeoJS returned an invalid response.");
  const data = value as Record<string, unknown>;
  if (
    typeof data.country_code !== "string" ||
    !/^[A-Z]{2}$/.test(data.country_code)
  )
    throw new Error("GeoJS could not identify a country for this IP.");
  const estimate: LocationEstimate = { countryCode: data.country_code };
  const latitude = numeric(data.latitude),
    longitude = numeric(data.longitude),
    accuracyKm = numeric(data.accuracy);
  if (
    typeof data.city === "string" &&
    data.city.trim() &&
    data.city.trim().toLowerCase() !== "unknown" &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 &&
    Number.isFinite(accuracyKm) &&
    accuracyKm > 0
  ) {
    estimate.cityCenter = {
      latitude,
      longitude,
      reportedCity: data.city.trim(),
      accuracyKm,
    };
  }
  return estimate;
}

type Request = (options: {
  url: string;
  throw: false;
}) => Promise<{ status: number; json: unknown }>;

export function geoJSProvider(request: Request): LocationProvider {
  return {
    async locate() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          request({ url: endpoint, throw: false }).catch(() => {
            throw new Error(
              "Could not reach GeoJS. Check your connection and try again.",
            );
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("GeoJS timed out. Try again.")),
              4000,
            );
          }),
        ]);
        if (response.status === 429)
          throw new Error("GeoJS rate limit reached. Try again later.");
        if (response.status !== 200)
          throw new Error(
            `GeoJS returned HTTP ${response.status}. Try again later.`,
          );
        return parseGeoJS(response.json);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
