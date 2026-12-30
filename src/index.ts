import type { Plugin } from "@oxlint/plugins";

import matchServiceSpanName from "./rules/match-service-span-name.ts";
import noDiscardedTelemetryLayer from "./rules/no-discarded-telemetry-layer.ts";
import noDroppedError from "./rules/no-dropped-error.ts";
import noDynamicSpanName from "./rules/no-dynamic-span-name.ts";
import noRunOutsideBoundary from "./rules/no-run-outside-boundary.ts";
import noSensitiveTelemetry from "./rules/no-sensitive-telemetry.ts";
import noSwallowedCause from "./rules/no-swallowed-cause.ts";
import requireServiceSpan from "./rules/require-service-span.ts";

const plugin: Plugin = {
  meta: { name: "effect-observability" },
  rules: {
    "match-service-span-name": matchServiceSpanName,
    "no-discarded-telemetry-layer": noDiscardedTelemetryLayer,
    "no-dropped-error": noDroppedError,
    "no-dynamic-span-name": noDynamicSpanName,
    "no-run-outside-boundary": noRunOutsideBoundary,
    "no-sensitive-telemetry": noSensitiveTelemetry,
    "no-swallowed-cause": noSwallowedCause,
    "require-service-span": requireServiceSpan,
  },
};

export default plugin;
