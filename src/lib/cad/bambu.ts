import { strToU8, zipSync } from 'fflate';
import type { Manifold } from 'manifold-3d';

// The Studio importer identifies project archives by the Application prefix.
// Keep the producer in Designer and reference installed system presets so the
// printer's start/end code and material calibration stay with the slicer.
const profiles = {
	balanced: {
		layer_height: '0.2', wall_loops: '3', sparse_infill_pattern: 'gyroid',
		sparse_infill_density: '12%', top_shell_layers: '5', bottom_shell_layers: '4'
	},
	fast: {
		layer_height: '0.24', wall_loops: '2', sparse_infill_pattern: 'adaptivecubic',
		sparse_infill_density: '8%', top_shell_layers: '4', bottom_shell_layers: '4'
	}
};
// X2D has two tools, each with three supported nozzle variants. Studio's
// headless importer also needs the tool mapping before resolving presets.
const extruders = ['Direct Drive', 'Bowden'];
const variants = extruders.map(tool => ['Standard', 'High Flow', 'E3D High Flow'].map(v => tool + ' ' + v));
const ids = ['1', '1', '1', '2', '2', '2'];
const settings = {
	version: '02.09.02.65',
	printer_settings_id: 'Bambu Lab X2D 0.4 nozzle', printer_model: 'Bambu Lab X2D',
	printer_variant: '0.4', nozzle_diameter: ['0.4', '0.4'],
	printable_area: ['0x0', '256x0', '256x256', '0x256'], printable_height: '261',
	extruder_type: extruders, printer_structure: 'corexy', master_extruder_id: '1',
	extruder_printable_area: ['0x0,256x0,256x256,0x256', '20.5x0,256x0,256x256,20.5x256'],
	extruder_printable_height: ['261', '256'], extruder_offset: ['0x0', '0x0'],
	extruder_variant_list: variants.map(v => v.join(',')), physical_extruder_map: ['1', '0'],
	printer_extruder_variant: variants.flat(), print_extruder_variant: variants.flat(),
	printer_extruder_id: ids, print_extruder_id: ids,
	nozzle_volume_type: ['Standard', 'Standard'], default_nozzle_volume_type: ['Standard', 'Standard'],
	extruder_nozzle_count: ['1', '1'], extruder_max_nozzle_count: ['1', '1'],
	extruder_nozzle_diameter: ['0.4', '0.4'], extruder_nozzle_slot: ['0', '1'],
	extruder_nozzle_stats: ['Standard#1', 'Standard#1'], extruder_nozzle_volume_type: ['Standard', 'Standard'],
	filament_settings_id: ['Bambu PLA Basic @BBL X2D 0.4 nozzle'],
	filament_type: ['PLA'], filament_colour: ['#00AE42'], filament_diameter: ['1.75'],
	filament_density: ['1.26'], filament_ids: ['GFA00'], filament_vendor: ['Bambu Lab'],
	filament_extruder_variant: ['Direct Drive Standard'], filament_is_support: ['0'],
	filament_map: ['1'], filament_map_2: ['1'], filament_map_mode: 'Auto For Flush',
	filament_nozzle_map: ['1'], filament_volume_map: ['0'], filament_diameter_map: ['0.4'],
	filament_extruder_compatibility: ['0'], extruder_ams_count: [], ams_nozzle_idx: ['0'],
	enable_prime_tower: '0'
};

const types = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="config" ContentType="application/octet-stream"/>
</Types>`;
const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
const config = `<?xml version="1.0" encoding="UTF-8"?>
<config>
 <object id="1">
  <metadata key="name" value="Gridfinity"/>
  <metadata key="extruder" value="1"/>
  <part id="1" subtype="normal_part"><metadata key="name" value="Gridfinity"/></part>
 </object>
 <plate>
  <metadata key="plater_id" value="1"/>
  <model_instance>
   <metadata key="object_id" value="1"/>
   <metadata key="instance_id" value="0"/>
   <metadata key="identify_id" value="1"/>
  </model_instance>
 </plate>
</config>`;

export function bambuProject(solid: Manifold, profile: keyof typeof profiles = 'balanced') {
	const process = profiles[profile];
	const project = {
		...settings, ...process,
		print_settings_id: Number(process.layer_height).toFixed(2) + 'mm Standard @BBL X2D',
		different_settings_to_system: [Object.keys(process).join(';'), '', '']
	};
	const { min, max } = solid.boundingBox();
	if (max[0] - min[0] > 256 || max[1] - min[1] > 256 || max[2] - min[2] > 261) {
		throw new RangeError('Part exceeds the Bambu Lab X2D build volume');
	}
	const x = 128 - (min[0] + max[0]) / 2;
	const y = 128 - (min[1] + max[1]) / 2;
	const { vertProperties: v, triVerts: t, numProp } = solid.getMesh();
	const model = [`<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
 xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">
 <metadata name="Application">BambuStudio-${settings.version}</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
 <metadata name="Designer">Gridfinity Generator</metadata>
 <resources><object id="1" type="model"><mesh><vertices>`];
	for (let i = 0; i < v.length; i += numProp) {
		model.push(`<vertex x="${v[i]}" y="${v[i+1]}" z="${v[i+2]}"/>`);
	}
	model.push('</vertices><triangles>');
	for (let i = 0; i < t.length; i += 3) {
		model.push(`<triangle v1="${t[i]}" v2="${t[i+1]}" v3="${t[i+2]}"/>`);
	}
	model.push(`</triangles></mesh></object></resources>
 <build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 ${x} ${y} ${-min[2]}"/></build>
</model>`);
	const bytes = zipSync({
		'[Content_Types].xml': strToU8(types), '_rels/.rels': strToU8(relationships),
		'3D/3dmodel.model': strToU8(model.join('\n')),
		'Metadata/project_settings.config': strToU8(JSON.stringify(project)),
		'Metadata/model_settings.config': strToU8(config)
	});
	return new Blob([bytes], { type: 'model/3mf' });
}
