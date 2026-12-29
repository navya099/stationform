// CivilCraft writes the base IFC4X3 model, including the building, storey and body context.
export function appendIfcStationDetails({ text, tags }, spaces, height, hosts, { guid, formatString, formatReal }) {
  const storeyId = Object.keys(tags).find((id) => tags[id] === 'storey|station-building|0');
  const storey = storeyId && new RegExp(
    `^(#\\d+)=IFCBUILDINGSTOREY\\('${RegExp.escape(storeyId)}',\\$,'Level 1',\\$,\\$,(#\\d+),`, 'm',
  ).exec(text);
  const body = /^(#\d+)=IFCGEOMETRICREPRESENTATIONSUBCONTEXT\('Body','Model',/m.exec(text);
  const end = /\n#(\d+)=[^\n]+;\nENDSEC;\nEND-ISO-10303-21;\n$/.exec(text);
  if (!storey || !body || !end) throw new Error('IFC에서 역사 층과 형상 정보를 찾을 수 없습니다.');

  let next = Number(end[1]);
  const lines = [];
  const add = (entity) => {
    const ref = `#${++next}`;
    lines.push(`${ref}=${entity};`);
    return ref;
  };
  const id = (tag) => formatString(guid(tag));
  const point = (...coords) => add(`IFCCARTESIANPOINT((${coords.map(formatReal).join(',')}))`);
  const axis = (location) => add(`IFCAXIS2PLACEMENT3D(${location},$,$)`);
  const identity = axis(point(0, 0, 0));
  const up = add('IFCDIRECTION((0.,0.,1.))');

  function extrude(footprint, depth) {
    const origin = footprint[0];
    const ring = footprint.map(({ x, y }) => [x - origin.x, y - origin.y]);
    const [, [ax, ay], , [bx, by]] = ring;
    if (ax * by - ay * bx < 0) ring.reverse();
    const points = ring.map((xy) => point(...xy));
    const curve = add(`IFCPOLYLINE((${points.join(',')},${points[0]}))`);
    const profile = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${curve})`);
    const solid = add(`IFCEXTRUDEDAREASOLID(${profile},${identity},${up},${formatReal(depth)})`);
    const shape = add(`IFCSHAPEREPRESENTATION(${body[1]},'Body','SweptSolid',(${solid}))`);
    const representation = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${shape}))`);
    return { representation, origin };
  }
  const members = spaces.map(({ name, area, footprint }, index) => {
    const { representation, origin } = extrude(footprint, height);
    const placement = add(`IFCLOCALPLACEMENT(${storey[2]},${axis(point(origin.x, origin.y, 0))})`);
    const space = add(`IFCSPACE(${id(index)},$,${formatString(name)},$,$,${placement},${representation},$,.ELEMENT.,.SPACE.,$)`);
    const quantity = add(`IFCQUANTITYAREA('NetFloorArea',$,$,${formatReal(area)},$)`);
    const quantities = add(`IFCELEMENTQUANTITY(${id(`qto|${index}`)},$,'Qto_SpaceBaseQuantities',$,$,(${quantity}))`);
    add(`IFCRELDEFINESBYPROPERTIES(${id(`rel-qto|${index}`)},$,$,$,(${space}),${quantities})`);
    return space;
  });
  if (members.length) add(`IFCRELAGGREGATES(${id('aggregate')},$,$,$,${storey[1]},(${members.join(',')}))`);
  for (const { tag, body: slab, openings } of hosts) {
    const host = new RegExp(`^(#\\d+)=IFC(?:SLAB|ROOF)\\([^\\n]*,(#\\d+),#\\d+,'ls\\|${tag}',`, 'm').exec(text);
    if (!host) throw new Error('IFC에서 개구부의 모체를 찾을 수 없습니다.');
    for (const { name, side, pts } of openings) {
      const key = `opening|${tag}|${side}`;
      const { representation, origin } = extrude(pts, slab.z1 - slab.z0);
      const placement = add(`IFCLOCALPLACEMENT(${host[2]},${axis(point(origin.x, origin.y, slab.z0))})`);
      const opening = add(`IFCOPENINGELEMENT(${id(key)},$,${formatString(name + ' 개구부')},$,$,${placement},${representation},$,.OPENING.)`);
      add(`IFCRELVOIDSELEMENT(${id(key + '|voids')},$,$,$,${host[1]},${opening})`);
    }
  }
  return text.replace('\nENDSEC;\nEND-ISO-10303-21;', () => `\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
}
