"""Lay out acrylic pieces and write them as a LightBurn project (.lbrn2).

A project holds one page per acrylic color. Layers only name an entry in the
operator's LightBurn material library. The app never writes speed, power or
any other cut setting.
"""
import re
from xml.sax.saxutils import quoteattr

INCH_MM = 25.4
SHEET_WIDTH_MM = 19 * INCH_MM
SHEET_HEIGHT_MM = 12 * INCH_MM
# Real sheets vary a little, so every edge keeps a margin.
SHEET_MARGIN_MM = 5.0
PIECE_GAP_MM = 3.0
USABLE_WIDTH_MM = SHEET_WIDTH_MM - 2 * SHEET_MARGIN_MM
USABLE_HEIGHT_MM = SHEET_HEIGHT_MM - 2 * SHEET_MARGIN_MM

# Notes sit beside their piece on the guide layer, so they are never cut.
NOTE_GAP_MM = 3.0

GUIDE_CUT_INDEX = 2
# Page material -> (LightBurn layer number, material library entry).
# LightBurn fixes each layer's color: 0 black, 1 blue, 2 red, 4 yellow.
MATERIAL_LAYERS = {
    "solid": (0, "Cut Solid"),
    "glitter": (1, "Cut Glitter"),
    "white": (4, "Cut Detailed"),
}
MATERIAL_LIBRARY_PATH = '1/8" Acrylic/0.0000/'

UI_PREFS = (
    ("Optimize_ByLayer", 0), ("Optimize_ByGroup", -1), ("Optimize_ByPriority", 1),
    ("Optimize_WhichDirection", 0), ("Optimize_InnerToOuter", 1), ("Optimize_ByDirection", 0),
    ("Optimize_ReduceTravel", 1), ("Optimize_HideBacklash", 0), ("Optimize_ReduceDirChanges", 0),
    ("Optimize_ChooseCorners", 0), ("Optimize_AllowReverse", 1), ("Optimize_RemoveOverlaps", 0),
    ("Optimize_OptimalEntryPoint", 1), ("Optimize_OverlapDist", 0.025),
)


def make_piece(contours, guide_contours=(), mirrored=False, note=None):
    """Move a piece to its own top-left corner.

    Contours are (points, is_closed) pairs in millimeters. Guide contours keep
    their place on the piece but do not affect the space it takes. A note is
    {"contours", "width", "height"}, drawn to the left of the piece.
    """
    points = [point for contour, _ in contours for point in contour]
    if not points:
        return None
    sign = -1 if mirrored else 1
    left = min(sign * x for x, _ in points)
    top = min(y for _, y in points)

    def place(source):
        return [([(sign * x - left, y - top) for x, y in contour], closed) for contour, closed in source]

    return {
        "contours": place(contours),
        "guides": place(guide_contours),
        "width": max(sign * x for x, _ in points) - left,
        "height": max(y for _, y in points) - top,
        "note": note,
    }


def is_oversized(piece):
    return piece["width"] > USABLE_WIDTH_MM or piece["height"] > USABLE_HEIGHT_MM


def pack_sheets(pieces):
    """Fill sheets in order: down the right edge, then the next column to its left.

    Returns sheets of (piece, from_right, from_top), measured from the margin.
    A note keeps the pieces after it clear, but may reach past the sheet's edge,
    because it is not cut.
    """
    sheets = [[]]
    from_right = from_top = column_width = 0.0
    for piece in pieces:
        if from_top and from_top + piece["height"] > USABLE_HEIGHT_MM:
            from_right += column_width + PIECE_GAP_MM
            from_top = column_width = 0.0
        if sheets[-1] and from_right + piece["width"] > USABLE_WIDTH_MM:
            sheets.append([])
            from_right = from_top = column_width = 0.0
        sheets[-1].append((piece, from_right, from_top))
        note = piece["note"]
        from_top += max(piece["height"], note["height"] if note else 0.0) + PIECE_GAP_MM
        column_width = max(column_width, piece["width"] + (NOTE_GAP_MM + note["width"] if note else 0.0))
    return sheets


def format_mm(value):
    return f"{value:.3f}".rstrip("0").rstrip(".") if abs(value) >= 0.0005 else "0"


def path_shape(points, closed, cut_index):
    vertices = []
    for x, y in points:
        vertex = (format_mm(x), format_mm(y))
        if not vertices or vertices[-1] != vertex:
            vertices.append(vertex)
    if closed and len(vertices) > 1 and vertices[0] == vertices[-1]:
        vertices.pop()
    if len(vertices) < (3 if closed else 2):
        return ""
    count = len(vertices)
    vertex_list = "".join(f"V{x} {y}c0x1c1x1" for x, y in vertices)
    lines = "".join(f"L{index} {(index + 1) % count}" for index in range(count if closed else count - 1))
    return (
        f'<Shape Type="Path" CutIndex="{cut_index}"><XForm>1 0 0 1 0 0</XForm>'
        f"<VertList>{vertex_list}</VertList><PrimList>{lines}</PrimList></Shape>\n"
    )


def piece_group(contours, piece, from_right, from_top, cut_index):
    # The project's origin is the bed's top right corner, so x grows to the left.
    right = SHEET_MARGIN_MM + from_right + piece["width"]
    top = SHEET_MARGIN_MM + from_top
    shapes = "".join(
        path_shape([(right - x, top + y) for x, y in points], closed, cut_index)
        for points, closed in contours
    )
    if not shapes:
        return ""
    return f'<Shape Type="Group"><XForm>1 0 0 1 0 0</XForm><Children>\n{shapes}</Children></Shape>\n'


def note_group(piece, from_right, from_top):
    note = piece["note"]
    if not note:
        return ""
    # Centered on the piece, or level with its top when the note is taller.
    down = max(0.0, (piece["height"] - note["height"]) / 2)
    contours = [
        ([(x - NOTE_GAP_MM - note["width"], y + down) for x, y in points], closed)
        for points, closed in note["contours"]
    ]
    return piece_group(contours, piece, from_right, from_top, GUIDE_CUT_INDEX)


def cut_settings():
    layers = [
        f'<CutSetting type="Cut"><index Value="{index}"/><name Value="{entry}"/>'
        f"<LinkPath Value={quoteattr(MATERIAL_LIBRARY_PATH + entry, {chr(34): '&quot;'})}/>"
        f'<priority Value="{index}"/></CutSetting>\n'
        for index, entry in MATERIAL_LAYERS.values()
    ]
    # Names on borders and notes are only there to read, so the output is off.
    layers.insert(2, (
        f'<CutSetting type="Scan"><index Value="{GUIDE_CUT_INDEX}"/><name Value="Guide, not cut"/>'
        f'<doOutput Value="0"/><priority Value="{GUIDE_CUT_INDEX}"/></CutSetting>\n'
    ))
    return "".join(layers)


def attribute(value):
    # Control characters are not allowed in XML, even escaped.
    return quoteattr(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value)))


def build_lightburn_project(pages):
    """Write pages of {"name", "material", "pieces"} as one project."""
    sheets = []
    for page in pages:
        for index, sheet in enumerate(pack_sheets(page["pieces"]) if page["pieces"] else []):
            sheets.append((f"{page['name']} {index + 1}" if index else page["name"], page["material"], sheet))
    if not sheets:
        raise ValueError("There is nothing to cut in this batch.")

    def sheet_shapes(material, sheet):
        cut_index = MATERIAL_LAYERS[material][0]
        return "".join(
            piece_group(piece["contours"], piece, from_right, from_top, cut_index)
            + piece_group(piece["guides"], piece, from_right, from_top, GUIDE_CUT_INDEX)
            + note_group(piece, from_right, from_top)
            for piece, from_right, from_top in sheet
        )

    prefs = "".join(f'<{name} Value="{value}"/>' for name, value in UI_PREFS)
    # LightBurn keeps the first page's shapes at the top level and wraps the others.
    first_name, first_material, first_sheet = sheets[0]
    parts = [
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<LightBurnProject AppVersion="2.2.01" DeviceName="Polar 2" FormatVersion="1" MaterialHeight="0" '
        f'MirrorX="True" MirrorY="True" AskForSendName="True" CurrentPage="0" Page0Name={attribute(first_name)}>\n'
        '<VariableText><Start Value="0"/><End Value="999"/><Current Value="0"/><Increment Value="1"/>'
        f'<AutoAdvance Value="0"/></VariableText>\n<UIPrefs>{prefs}</UIPrefs>\n',
        cut_settings(),
        sheet_shapes(first_material, first_sheet),
    ]
    for name, material, sheet in sheets[1:]:
        parts.append(
            f'<Shape Type="Group" SubType="Page" Name={attribute(name)}><XForm>1 0 0 1 0 0</XForm><Children>\n'
            f"{sheet_shapes(material, sheet)}</Children></Shape>\n"
        )
    parts.append('<Notes ShowOnLoad="0" Notes=""/>\n</LightBurnProject>\n')
    return "".join(parts)
