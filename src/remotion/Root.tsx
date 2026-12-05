import React from 'react';
import { Composition } from 'remotion';
import { PressDocumentFitLaunch30s } from './compositions/PressDocumentFitLaunch30s';
import { PressDocumentFitWalkthrough90s } from './compositions/PressDocumentFitWalkthrough90s';
import {
  DEFAULT_COMPARE_PAIR,
  LAUNCH_30S_FRAMES,
  VIDEO_FPS,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  WALKTHROUGH_90S_FRAMES,
} from './videoCatalog';

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="PressDocumentFitLaunch30s"
        component={PressDocumentFitLaunch30s}
        durationInFrames={LAUNCH_30S_FRAMES}
        fps={VIDEO_FPS}
        width={VIDEO_WIDTH}
        height={VIDEO_HEIGHT}
        defaultProps={{
          showCaptions: true,
          comparePair: DEFAULT_COMPARE_PAIR,
        }}
      />
      <Composition
        id="PressDocumentFitWalkthrough90s"
        component={PressDocumentFitWalkthrough90s}
        durationInFrames={WALKTHROUGH_90S_FRAMES}
        fps={VIDEO_FPS}
        width={VIDEO_WIDTH}
        height={VIDEO_HEIGHT}
        defaultProps={{
          showCaptions: true,
          comparePair: DEFAULT_COMPARE_PAIR,
        }}
      />
    </>
  );
};
