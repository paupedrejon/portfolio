import { parsePlaceRef, type PlaceRef } from "./place-match";

export type { PlaceRef } from "./place-match";

export type ItineraryDay = {
  title: string;
  city?: string;
  summary?: string;
  activities: {
    name: string;
    price?: string;
    tip?: string;
    time?: string;
    bookingLabel?: string;
    /** Optional entity for image resolution (Fase 2). */
    place?: PlaceRef | null;
  }[];
};

export type TransportLeg = {
  kind?: "flight" | "train" | "bus" | "ferry" | string;
  label?: string;
  fromCode?: string;
  toCode?: string;
  fromCity?: string;
  toCity?: string;
  operator?: string;
  date?: string;
  depart?: string;
  arrive?: string;
  duration?: string;
  vehicleNo?: string;
  price?: string;
  note?: string;
};

export type ItineraryPlan = {
  title: string;
  tagline: string;
  datesLabel?: string;
  luxuryLabel?: string;
  palette: {
    bg: string;
    ink: string;
    accent: string;
    paper: string;
  };
  legs?: TransportLeg[];
  transport: {
    outbound: string;
    inbound: string;
    note?: string;
  };
  stays: {
    name: string;
    city?: string;
    price?: string;
    nightly?: string;
    vibe?: string;
    nights?: string;
    /** Where to book this exact stay */
    platform?: "booking" | "airbnb";
    place?: PlaceRef | null;
  }[];
  budget: { label: string; amount: string }[];
  /** Estimated total per person */
  budgetPerPerson?: string;
  /** Estimated total for the whole group */
  budgetTotal?: string;
  days: ItineraryDay[];
  disclaimer?: string;
};

function normalizePlanPlaces(data: ItineraryPlan): ItineraryPlan {
  return {
    ...data,
    stays: (data.stays || []).map((s) => ({
      ...s,
      place: parsePlaceRef((s as { place?: unknown }).place),
    })),
    days: (data.days || []).map((d) => ({
      ...d,
      activities: (d.activities || []).map((a) => ({
        ...a,
        place: parsePlaceRef((a as { place?: unknown }).place),
      })),
    })),
  };
}

export function parseItineraryJson(raw: string): ItineraryPlan | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const text = (fenced?.[1] || raw).trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(text.slice(start, end + 1)) as ItineraryPlan;
    if (!data?.title || !Array.isArray(data.days)) return null;
    return normalizePlanPlaces(data);
  } catch {
    return null;
  }
}
