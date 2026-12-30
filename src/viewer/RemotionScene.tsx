import { Player, type PlayerRef } from "@remotion/player";
import { useLayoutEffect, useRef } from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import type { Scene } from "../shared/making-of";

type Content = {
  items: string[];
  settings: NonNullable<Scene["remotion"]>;
  focus: number;
};

const width = 800;
const fps = 30;
const durationInFrames = 30;
const lastFrame = durationInFrames - 1;

function Cards({ items, settings, focus }: Content) {
  const frame = useCurrentFrame();
  const amount = interpolate(frame, [0, lastFrame], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const spotlight = settings.layout === "spotlight";

  return (
    <AbsoluteFill
      className={
        "mo-remotion-tiles" + (spotlight ? " mo-remotion-spotlight" : "")
      }
      style={{
        display: "grid",
        gridTemplateColumns:
          spotlight || items.length === 1 ? "1fr" : "1fr 1fr",
      }}
    >
      {items.map((item, index) => {
        const active = index + 1 === focus;
        if (spotlight && !active) return null;
        return (
          <div
            className="mo-remotion-card"
            key={index}
            aria-current={active || undefined}
            style={
              active
                ? {
                    opacity: 0.65 + amount * 0.35,
                    transform: spotlight
                      ? `scale(${0.94 + amount * 0.06})`
                      : `translateY(${(1 - amount) * 18}px)`,
                  }
                : undefined
            }
          >
            <strong>{item}</strong>
            {settings.details?.[index] && (
              <span>{settings.details[index]}</span>
            )}
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

export function RemotionScene({
  scene,
  settings,
  cueIndex,
  progress,
}: {
  scene: Scene;
  settings: NonNullable<Scene["remotion"]>;
  cueIndex: number;
  progress: number;
}) {
  const player = useRef<PlayerRef>(null);
  const items = scene.items;
  const focus = scene.cues[cueIndex].focus;
  const frame = Math.round(progress * lastFrame);
  const longText = items.some(
    (item, index) =>
      item.length + (settings.details?.[index]?.length ?? 0) > 105,
  );
  const height =
    settings.layout === "spotlight"
      ? longText
        ? 350
        : 280
      : Math.ceil(items.length / 2) * (longText ? 275 : 190);
  // The narration and captions already share a clock. Remotion renders the
  // requested frame while paused so seeking and pausing use that same clock.
  useLayoutEffect(() => {
    player.current?.seekTo(frame);
  }, [frame, cueIndex]);

  return (
    <div
      className="mo-remotion"
      data-visual="remotion"
      data-layout={settings.layout}
    >
      <Player
        ref={player}
        component={Cards}
        inputProps={{ items, settings, focus }}
        initialFrame={frame}
        durationInFrames={durationInFrames}
        compositionWidth={width}
        compositionHeight={height}
        fps={fps}
        controls={false}
        clickToPlay={false}
        spaceKeyToPlayOrPause={false}
        allowFullscreen={false}
        numberOfSharedAudioTags={0}
        style={{ width: "100%", aspectRatio: `${width} / ${height}` }}
        errorFallback={() => (
          <div className="mo-remotion-static">
            <strong>{items[focus - 1]}</strong>
            {settings.details?.[focus - 1]}
          </div>
        )}
      />
    </div>
  );
}
