import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  FLEET_SEGMENTS,
  parseFleetSegment,
  type FleetSegment,
} from "@/modules/smartflow-docs/domain/fleetType";

/** Kanban separado por tipo de frota (demanda 01): Frota própria ou Terceiros, sem mistura. */
export function FleetSegmentTabs({
  value,
  counts,
  onChange,
}: {
  value: FleetSegment;
  counts: Record<FleetSegment, number>;
  onChange: (segment: FleetSegment) => void;
}) {
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const segment = parseFleetSegment(next);
        if (segment) onChange(segment);
      }}
    >
      <TabsList aria-label="Tipo de frota">
        {FLEET_SEGMENTS.map((segment) => (
          <TabsTrigger
            key={segment.id}
            value={segment.id}
            data-smartflow-segment={segment.id}
            className="gap-1.5 text-[12px]"
          >
            {segment.label}
            <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground">
              {counts[segment.id]}
            </span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
