"""Independent IFC 4.3 ADD2 reader/schema checks (IfcOpenShell 0.9.0.post1).

Run in a clean Python environment after `pip install ifcopenshell==0.9.0.post1`.
Use --make-fixture once to reproduce the original rotated millimetre fixture.
"""
import json
import sys
from pathlib import Path
import ifcopenshell
import ifcopenshell.validate

folder = Path(__file__).resolve().parents[1] / "examples" / "ifc"
if "--make-fixture" in sys.argv:
    model = ifcopenshell.open(folder / "kstruct-analitico.ifc")
    for point in model.by_type("IfcCartesianPoint"):
        point.Coordinates = tuple(v * 1000 for v in point.Coordinates)
    for profile in model.by_type("IfcRectangleProfileDef"):
        profile.XDim *= 1000
        profile.YDim *= 1000
    for panel in model.by_type("IfcStructuralSurfaceMember"):
        panel.Thickness *= 1000
    model.by_type("IfcSIUnit")[0].Prefix = "MILLI"
    pt = model.create_entity("IfcCartesianPoint", (100000.0, 200000.0, 0.0))
    parent_axis = model.create_entity("IfcAxis2Placement3D", pt, None, None)
    parent = model.create_entity("IfcLocalPlacement", None, parent_axis)
    child = model.by_type("IfcStructuralCurveMember")[0].ObjectPlacement
    child.PlacementRelTo = parent
    child.RelativePlacement = model.create_entity(
        "IfcAxis2Placement3D", model.create_entity("IfcCartesianPoint", (0.0, 0.0, 0.0)),
        model.create_entity("IfcDirection", (0.0, 0.0, 1.0)),
        model.create_entity("IfcDirection", (0.0, 1.0, 0.0)),
    )
    model.write(folder / "milimetros-rotacionado.ifc")

reports = []
for path in folder.glob("*.ifc"):
    model = ifcopenshell.open(path)
    assert model.schema_identifier == "IFC4X3_ADD2"
    log = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(model, log, express_rules=True)
    if log.statements:
        print(json.dumps(log.statements, default=str, ensure_ascii=False, indent=2))
        raise SystemExit("Independent IFC schema validation failed: " + path.name)
    members = model.by_type("IfcStructuralCurveMember")
    panels = model.by_type("IfcStructuralSurfaceMember")
    assert len(members) == 1 and len(panels) == 1
    assert len(model.by_type("IfcRelConnectsStructuralMember")) == 2
    assert len({x.GlobalId for x in model.by_type("IfcRoot")}) == len(model.by_type("IfcRoot"))
    reports.append({"file": path.name, "schema": model.schema_identifier, "members": len(members), "panels": len(panels), "schema_errors": 0})
print(json.dumps(reports, ensure_ascii=False, indent=2))
