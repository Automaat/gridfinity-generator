export interface BinParams {
	width: number;
	length: number;
	height: number;
	wallThickness: number;
	magnetHoles: boolean;
	// Restrict magnet holes to the bin's 4 outer corners instead of every tile.
	magnetCornersOnly: boolean;
	screwHoles: boolean;
	stackingLip: 'standard' | 'none' | 'reduced';
	labelTab: boolean;
	dividersX: number;
	dividersY: number;
	lightweightDividers: boolean;
	scoopWalls: ('back' | 'front' | 'left' | 'right')[];
	scoopRadius: number;
	wallCut: boolean;
	wallCutSide: 'back' | 'front' | 'left' | 'right';
	wallCutLowFraction: number;
	wallCutRun: number;
	// Split an oversized bin into printer-bed-sized pieces along grid lines. Off by
	// default — the bin flow is untouched unless the user opts in. Pieces are flush
	// (glue/tape the cut faces); see bin-split.ts for the layout math.
	splitToFit: boolean;
	bedWidth: number; // mm — printer bed size, the split target
	bedDepth: number;
	splitAlgorithm: 'ideal' | 'incremental';
	splitLayout: 'zip' | 'combined'; // multi-piece STL delivery
	// Per-divider positions as fractions (0..1) across the interior, measured from
	// the low wall. Optional: absent or length≠count means even spacing (the
	// default until a divider is dragged in the 3D view).
	dividerPosX?: number[] | undefined;
	dividerPosY?: number[] | undefined;
}

export const defaultParams: BinParams = {
	width: 2,
	length: 1,
	height: 3,
	wallThickness: 1.2,
	magnetHoles: false,
	magnetCornersOnly: false,
	screwHoles: false,
	stackingLip: 'standard',
	labelTab: false,
	dividersX: 0,
	dividersY: 0,
	lightweightDividers: false,
	scoopWalls: [],
	scoopRadius: 0,
	wallCut: false,
	wallCutSide: 'front',
	wallCutLowFraction: 0,
	wallCutRun: 1,
	splitToFit: false,
	bedWidth: 220,
	bedDepth: 220,
	splitAlgorithm: 'ideal',
	splitLayout: 'zip'
};
