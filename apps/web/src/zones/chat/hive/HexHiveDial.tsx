import type { HiveMode, HiveSeat } from "@hlhaya-porta/contracts";
import { HIVE_ROLE_META, HIVE_STATUS_META } from "./hivePresets";

interface HexHiveDialProps {
  title: string;
  mode: HiveMode;
  running: boolean;
  seats: HiveSeat[];
  hoveredSeatId: string | null;
  selectedSeatId: string | null;
  onHoverSeat: (seatId: string | null) => void;
  onSelectSeat: (seatId: string) => void;
}

const VIEW_W = 360;
const VIEW_H = 316;
const CX = VIEW_W / 2;
const CY = VIEW_H / 2;
const CENTER_R = 44;
const SEAT_R = 39;
const ORBIT_R = 104;

function flatHexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function shortModelName(model: string): string {
  const trimmed = model
    .replace(/^(?:openai|anthropic|google)\//i, "")
    .replace(/^claude-/i, "");
  return trimmed.length > 11 ? trimmed.slice(0, 10) + "…" : trimmed;
}

export function HexHiveDial({
  title,
  mode,
  running,
  seats,
  hoveredSeatId,
  selectedSeatId,
  onHoverSeat,
  onSelectSeat,
}: HexHiveDialProps) {
  const count = Math.max(1, seats.length);
  const doneCount = seats.filter((s) => s.status === "done").length;

  return (
    <div className="hex-dial-wrap">
      <svg
        className="hex-dial-svg"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="group"
        aria-label={`蜂巢席位几何盘 · ${title}`}
      >
        {/* Subtle outer geometric ring */}
        <polygon
          className="hex-dial-guide"
          points={flatHexPoints(CX, CY, ORBIT_R + 28)}
        />

        {/* Spokes from center hub to each seat */}
        {seats.map((seat, index) => {
          const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
          const sx = CX + ORBIT_R * Math.cos(angle);
          const sy = CY + ORBIT_R * Math.sin(angle);
          const active =
            hoveredSeatId === seat.id ||
            selectedSeatId === seat.id ||
            seat.status === "thinking" ||
            seat.status === "working";
          return (
            <line
              key={`spoke-${seat.id}`}
              x1={CX}
              y1={CY}
              x2={sx}
              y2={sy}
              className={`hex-dial-spoke ${active ? "is-lit" : ""} is-${seat.status}`}
            />
          );
        })}

        {/* Center Hex Hub */}
        <g className={`hex-dial-hub ${running ? "is-running" : ""}`}>
          <polygon
            className="hex-dial-hub-outer"
            points={flatHexPoints(CX, CY, CENTER_R + 5)}
          />
          <polygon
            className="hex-dial-hub-core"
            points={flatHexPoints(CX, CY, CENTER_R)}
          />
          <text x={CX} y={CY - 10} textAnchor="middle" className="hex-dial-hub-kicker">
            HEX HIVE
          </text>
          <text x={CX} y={CY + 7} textAnchor="middle" className="hex-dial-hub-mode">
            {mode === "council" ? "独立议事" : "分工协同"}
          </text>
          <text x={CX} y={CY + 22} textAnchor="middle" className="hex-dial-hub-stat">
            {running ? "协同中…" : `${doneCount}/${seats.length} 席`}
          </text>
        </g>

        {/* Satellite Agent Hex Seats */}
        {seats.map((seat, index) => {
          const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
          const sx = CX + ORBIT_R * Math.cos(angle);
          const sy = CY + ORBIT_R * Math.sin(angle);
          const role = HIVE_ROLE_META[seat.role];
          const status = HIVE_STATUS_META[seat.status];
          const isHovered = hoveredSeatId === seat.id;
          const isSelected = selectedSeatId === seat.id;
          return (
            <g
              key={seat.id}
              className={[
                "hex-seat-node",
                `is-${seat.status}`,
                isHovered ? "is-hovered" : "",
                isSelected ? "is-selected" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              transform={`translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`}
              role="button"
              tabIndex={0}
              aria-label={`${seat.name}（${role.label} · ${seat.model} · ${status.label}）`}
              aria-pressed={isSelected}
              onMouseEnter={() => onHoverSeat(seat.id)}
              onMouseLeave={() => onHoverSeat(null)}
              onFocus={() => onHoverSeat(seat.id)}
              onBlur={() => onHoverSeat(null)}
              onClick={() => onSelectSeat(seat.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectSeat(seat.id);
                }
              }}
            >
              <polygon
                className="hex-seat-ring"
                points={flatHexPoints(0, 0, SEAT_R + 4)}
              />
              <polygon
                className="hex-seat-body"
                points={flatHexPoints(0, 0, SEAT_R)}
              />
              <text x={0} y={-13} textAnchor="middle" className="hex-seat-code">
                {role.code}
              </text>
              <text x={0} y={4} textAnchor="middle" className="hex-seat-name">
                {seat.name.length > 6 ? seat.name.slice(0, 5) + "…" : seat.name}
              </text>
              <text x={0} y={18} textAnchor="middle" className="hex-seat-model">
                {shortModelName(seat.model)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
