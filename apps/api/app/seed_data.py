"""Demo data for the pilot city, Tumakuru (Tumkur), Karnataka.

SHOPS: real business names and localities, as publicly listed on Justdial category pages (checked
Nov 2026: Car Spare Part Dealers, Automobile Spare Part Dealers, Maruti Suzuki Spare Part Dealers,
Car Battery Dealers, Lubricant Dealers in Tumkur). Only the name and locality are used. No owner
names, phone numbers, GSTINs or street addresses are stored, and none of these shops has joined or
endorsed Parts Kart: every one is flagged is_demo and shown as a demo listing.

Everything else about them is invented for the demo and must not be read as fact: the Type A / Type B
split, the brands they "deal in", their stock, answer scores and coordinates. Coordinates are the
locality's approximate centre (location_exact = false) with a few metres of spread so map pins do
not sit on top of each other.

PINCODES: real Tumakuru post office pincodes; coordinates are approximate (Justdial listing points
averaged with OpenStreetMap). Replace any of this with names approved by the project owner by
editing this file and running `python -m app.cli reset-demo`.
"""

CITY = {"name": "Tumakuru", "lat": 13.3372, "lng": 77.1011}  # Town Hall Circle

ZONES = [
    {"name": "Central Tumakuru", "lat": 13.3420, "lng": 77.0980, "radius": 4},
    {"name": "South-East Tumakuru", "lat": 13.3200, "lng": 77.1400, "radius": 6},
]

# pincode, zone index, area, lat, lng
PINCODES = [
    ("572101", 0, "Tumakuru City (B H Road)", 13.3415, 77.0975),
    ("572102", 0, "Gandhinagar, Shettihalli", 13.3300, 77.1130),
    ("572105", 0, "Maralur, Melekote", 13.3300, 77.0870),
    ("572106", 0, "Northern Extension, Dibbur", 13.3540, 77.0990),
    ("572107", 0, "Siddarthanagar, M C Campus", 13.3460, 77.0760),
    ("572103", 1, "Kuvempunagara, Batawadi", 13.3350, 77.1230),
    ("572104", 1, "Siddaganga Mutt, Kyathsandra", 13.3170, 77.1480),
    ("572168", 1, "Hirehalli", 13.2807, 77.1888),
]

# Locality centres (approximate), used to place shops at locality level.
LOCALITY = {
    "B H Road": (13.3402, 77.0958),
    "Gubbi Gate": (13.3455, 77.0886),
    "Santepet": (13.3440, 77.0910),
    "Mandipet": (13.3450, 77.1000),
    "Ashoka Road": (13.3430, 77.1020),
    "Chickpet": (13.3486, 77.1000),
    "Vinoba Nagar": (13.3418, 77.0983),
    "KEB Main Road": (13.3349, 77.0909),
    "SIT Extension": (13.3419, 77.1149),
    "Upparahalli": (13.3232, 77.0936),
    "Ring Road": (13.3455, 77.0886),
    "Dibbur": (13.3540, 77.0990),
    "SS Puram": (13.3320, 77.1133),
}

ALL = {"filters": "Bosch,Purolator", "brake-pads": "Brembo,Bosch,ASK", "oils": "Castrol,Shell,Motul", "batteries": "Exide,Amaron", "spark-plugs": "NGK,Bosch"}

# name, locality, pincode (None when the listing showed none), mode, answer score, days since stock list, categories
# Type A (SYNCED) shops get narrow, invented stock lists so most requests still go out as pings.
SHOPS = [
    ("M S Auto Parts", "Santepet", "572101", "SYNCED", 0.9, 0, {"filters": "Bosch", "brake-pads": "Bosch"}),
    ("Carshub", "Upparahalli", "572102", "SYNCED", 0.9, 0, {"oils": "Castrol,Shell", "batteries": "Exide"}),
    ("Western Trading Company Amaron Pitstop", "KEB Main Road", "572101", "SYNCED", 0.9, 0, {"batteries": "Amaron"}),
    ("IND Car Automobile", "Ring Road", "572105", "SYNCED", 0.85, 6, {"spark-plugs": "NGK"}),
    ("Essarr Automotives", "SIT Extension", "572103", "PING", 0.92, None, {"filters": "Bosch,Purolator", "brake-pads": "Bosch,ASK", "oils": "Castrol,Shell"}),
    ("SRS Automobiles And Agro Spare", "B H Road", "572101", "PING", 0.9, None, ALL),
    ("Sri Vinayaka Automobiles", "B H Road", "572101", "PING", 0.86, None, {"filters": "Bosch,Purolator", "brake-pads": "Brembo,Bosch", "spark-plugs": "NGK,Bosch"}),
    ("M B S Auto Parts", "Dibbur", "572106", "PING", 0.88, None, {"filters": "Bosch", "brake-pads": "Bosch,Brembo", "batteries": "Exide", "spark-plugs": "Bosch"}),
    ("Sn Tumkur Diesels", "Gubbi Gate", None, "PING", 0.8, None, {"filters": "Bosch,Purolator", "batteries": "Exide,Amaron"}),
    ("H B F Automobiles", "B H Road", "572101", "PING", 0.78, None, ALL),
    ("Tumkur Auto Mobiles", "Mandipet", None, "PING", 0.85, None, {"filters": "Purolator", "brake-pads": "ASK,Bosch", "oils": "Castrol", "spark-plugs": "NGK,Bosch"}),
    ("Tumkur Auto Parts", "Ring Road", "572101", "PING", 0.82, None, ALL),
    ("Spares City Automobiles", "Ring Road", None, "PING", 0.75, None, {"filters": "Bosch,Purolator", "brake-pads": "Brembo,ASK", "oils": "Shell,Motul"}),
    ("A1 Distributors", "B H Road", "572101", "PING", 0.7, None, ALL),
    ("Mjs Automobiles", "Ashoka Road", None, "PING", 0.88, None, {"filters": "Bosch", "brake-pads": "Bosch,Brembo", "oils": "Castrol,Motul", "batteries": "Amaron"}),
    ("A M Automobiles", "Ashoka Road", "572101", "PING", 0.8, None, ALL),
    ("J k automobiles", "Chickpet", "572101", "PING", 0.9, None, {"filters": "Bosch,Purolator", "brake-pads": "Brembo,ASK", "spark-plugs": "NGK"}),
    ("H K G N automobiles", "Vinoba Nagar", "572101", "PING", 0.6, None, {"filters": "Bosch", "oils": "Castrol,Shell", "spark-plugs": "NGK,Bosch"}),
    ("Nirmala Auto Electrical Works", "B H Road", "572101", "PING", 0.86, None, {"batteries": "Exide,Amaron"}),
    ("K B N Automobiles", "Ashoka Road", "572101", "PING", 0.8, None, {"oils": "Castrol,Shell,Motul"}),
    ("Labbaik Lubricants and Automobiles", "KEB Main Road", None, "PING", 0.84, None, {"oils": "Castrol,Motul"}),
    ("ENERGY CORE BATTERY LUBRICANTS", "Gubbi Gate", None, "PING", 0.8, None, {"batteries": "Exide,Amaron", "oils": "Shell"}),
]

# The company's own garage (fictional, ours): fits parts, keeps buffer stock, runs the sourcing desk.
HUB = {"name": "Parts Kart Flagship Garage", "locality": "SS Puram", "pincode": "572102"}

# Demo people: invented names and numbers. 9xxxxxxxxx numbers here belong to nobody in this system's sense.
RIDERS = [
    ("Manjunath K", "KA06 EH 2041"),
    ("Raghu B", "KA06 EJ 7713"),
    ("Santosh N", "KA06 EK 3390"),
    ("Kiran S", "KA06 EL 5528"),
    ("Prakash M", "KA06 EM 1186"),
]
CUSTOMERS = [("9333333001", "Demo Customer", "customer"), ("9333333002", "Demo Mechanic", "mechanic"), ("9333333003", "Kavya R", "customer"), ("9333333004", "Arjun Rao", "customer")]
TEAM = [("admin@partskart.local", "Ops Admin", "admin"), ("garage@partskart.local", "Garage Desk", "garage")]
