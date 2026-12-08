"""Who can move? Maneuver capability of each side of a close approach, from public information.

Sources: CelesTrak SATCAT operational status, carried in SOCRATES object names as [+] operational,
[-] non-operational, [P] partly operational, [B] backup, [S] spare, [X] extended mission, [?] unknown;
object type from catalog naming (DEB = debris, R/B = rocket body); propulsion from operators' public
mission descriptions, listed below."""
import re

STATUS = {"+": "operational", "-": "non-operational", "P": "partly operational", "B": "backup",
          "S": "spare", "X": "extended mission", "?": "status unknown", "D": "decayed"}

# Tracked mission assets: can the satellite itself perform an avoidance burn?
OWN = {
    25544: (True, "Performs debris avoidance maneuvers with Zvezda or docked Progress engines (NASA)."),
    20580: (False, "Has no propulsion system, so it cannot maneuver (NASA)."),
    43013: (True, "Has hydrazine thrusters; NASA conjunction assessment (CARA) plans its avoidance burns."),
    54234: (True, "Has hydrazine thrusters; NASA conjunction assessment (CARA) plans its avoidance burns."),
    49260: (True, "Has hydrazine thrusters; NASA conjunction assessment (CARA) plans its avoidance burns."),
}
ROLE_DEFAULT = {
    "navigation": (True, "GPS satellites carry station-keeping thrusters (U.S. Space Force)."),
    "satcom": (True, "Geostationary communications satellites carry station-keeping thrusters."),
    "sensor": (True, "Carries station-keeping thrusters."),
    "crewed": (True, "Crewed vehicles carry thrusters."),
}

# Other objects, matched on the start of the catalog name: (prefix, operator, can maneuver, why).
KNOWN = [
    ("STARLINK", "SpaceX", True, "Starlink satellites have ion thrusters and an autonomous collision-avoidance system; SpaceX shares their predicted orbits on Space-Track."),
    ("ONEWEB", "Eutelsat OneWeb", True, "OneWeb satellites have electric propulsion."),
    ("KUIPER", "Amazon", True, "Amazon Leo (Kuiper) satellites have electric propulsion."),
    ("AMAZON LEO", "Amazon", True, "Amazon Leo (Kuiper) satellites have electric propulsion."),
    ("IRIDIUM", "Iridium", True, "Iridium NEXT satellites have hydrazine thrusters."),
    ("GLOBALSTAR", "Globalstar", True, "Globalstar satellites have thrusters."),
    ("ISS", "NASA / Roscosmos", True, "The ISS performs debris avoidance maneuvers."),
    ("CSS", "CMSA", True, "The Tiangong station has thrusters."),
    ("TIANHE", "CMSA", True, "The Tiangong station has thrusters."),
    ("CREW DRAGON", "SpaceX", True, "Crew Dragon has thrusters."),
    ("DRAGON", "SpaceX", True, "Dragon has thrusters."),
    ("PROGRESS", "Roscosmos", True, "Progress has thrusters."),
    ("SOYUZ", "Roscosmos", True, "Soyuz has thrusters."),
    ("FLOCK", "Planet Labs", False, "Planet Flock CubeSats have no thrusters; they can only adjust drag slowly over days."),
    ("LEMUR", "Spire Global", False, "Spire Lemur CubeSats have no thrusters."),
    ("HST", "NASA", False, "Hubble has no propulsion system."),
]


def split_name(raw: str) -> tuple[str, str | None]:
    """'HST [+]' -> ('HST', '+'). Names without a status flag (own SGP4 screening) give None."""
    m = re.search(r"\s*\[(.)\]\s*$", raw)
    return (raw[:m.start()].strip(), m.group(1)) if m else (raw.strip(), None)


def own(asset: dict) -> dict:
    can, why = OWN.get(asset["norad_id"]) or ROLE_DEFAULT.get(asset.get("role"), (None, "Propulsion not recorded."))
    return {"name": asset["name"], "can": can, "why": why}


def other(name: str, status: str | None, in_active_catalog: bool = False) -> dict:
    n = name.upper()
    if re.search(r"\bDEB\b|\bDEBRIS\b", n):
        return {"name": name, "kind": "debris", "operator": None, "can": False, "why": "Debris: a fragment with no propulsion or control."}
    if re.search(r"\bR/B\b|ROCKET BODY|\bAKM\b|\bPKM\b", n):
        return {"name": name, "kind": "rocket body", "operator": None, "can": False, "why": "Spent rocket stage: no control after its mission."}
    if status in ("-", "D"):
        return {"name": name, "kind": "dead satellite", "operator": None, "can": False, "why": "Satellite listed as non-operational, so nobody can command it."}
    for prefix, op, can, why in KNOWN:
        if n.startswith(prefix):
            return {"name": name, "kind": "satellite", "operator": op, "can": can, "why": why}
    if status is None and not in_active_catalog:
        return {"name": name, "kind": "unknown", "operator": None, "can": None, "why": "No public status or propulsion record found."}
    state = STATUS.get(status or "+", "operational")
    return {"name": name, "kind": "satellite", "operator": None, "can": None,
            "why": f"Satellite listed as {state}; whether it has thrusters is not in the public record."}


def recommend(me: dict, them: dict) -> dict:
    """Which side should move, with the reason and a plain-language action."""
    a, b = me["can"], them["can"]
    who = them["operator"] or "the other object's operator"
    if a is False and b is False:
        mover, text = "none", (f"Neither object can maneuver: {me['name']} has no thrusters and {them['name']} is "
                               f"{ {'debris': 'debris', 'rocket body': 'a spent rocket body', 'dead satellite': 'a dead satellite'}.get(them['kind'], 'not maneuverable')}. "
                               "No avoidance burn is possible. Request an official conjunction data message (CDM) from the 18th/19th Space Defense Squadron, "
                               "turn the satellite to show the smallest cross-section if it can change attitude, and watch for new debris after the pass.")
    elif a and b is False:
        mover, text = "own", f"Move {me['name']}. {them['name']} cannot maneuver, so the avoidance burn is ours."
    elif a is False and b:
        mover, text = "other", (f"Ask {who} to move {them['name']}. {me['name']} cannot maneuver."
                                + (" Starlink satellites dodge automatically; confirm through Space-Track that SpaceX plans to maneuver." if who == "SpaceX" else ""))
    elif a and b:
        mover, text = "coordinate", (f"Both can maneuver. Coordinate with {who} so only one moves; by default {me['name']} moves, "
                                     f"after sharing the planned burn on Space-Track." + (" Starlink's automatic system plans around maneuvers published on Space-Track." if who == "SpaceX" else ""))
    elif a and b is None:
        mover, text = "own", f"Plan to move {me['name']}. It is not known whether {them['name']} can maneuver; contact its operator through Space-Track before burning."
    elif a is False:
        mover, text = "ask", (f"{me['name']} cannot maneuver and it is not known whether {them['name']} can. "
                              "Contact its operator through Space-Track; if it cannot move either, no avoidance burn is possible.")
    else:
        mover, text = "ask", "Maneuver capability is not recorded for this satellite. Check with the mission operations team."
    return {"own": me, "other": them, "mover": mover, "text": text}
