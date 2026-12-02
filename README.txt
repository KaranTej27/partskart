========================================================================
                              PARTS KART
                           READ THIS FIRST
========================================================================

WHAT IS THIS?

  Parts Kart brings car spare parts from local shops to your door.
  This folder holds the whole thing:

    1. THE SERVER    - the brain. Everything talks to it.
    2. THE WEBSITE   - for customers, shops, riders and the admin team.
    3. THE PHONE APP - one Android app for customers, shops and riders.

  IT IS A DEMO. It runs on your own computer.
  NO REAL MONEY is charged. NO REAL SMS is sent.
  The shop names are real, but their stock and answers are made up.


========================================================================
STEP 1.  WHAT YOU NEED (ONE TIME ONLY)
========================================================================

  Install these three programs on the computer:

    [ ] DOCKER DESKTOP
    [ ] PYTHON (version 3.12 or newer)
    [ ] NODE.JS

  For the phone app you also need:

    [ ] AN ANDROID PHONE
    [ ] THE PHONE AND THE COMPUTER ON THE SAME WI-FI


========================================================================
STEP 2.  START EVERYTHING
========================================================================

  1. Open this folder.
  2. Click the address bar at the top, type  powershell  and press ENTER.
     A blue or black window opens.
  3. Type this and press ENTER:

         npm.cmd run up

  4. WAIT. The first time takes a few minutes.
  5. When it prints the addresses, it is ready.

  LEAVE THAT WINDOW OPEN. If you close it, everything stops.

  IMPORTANT: type  npm.cmd  and not  npm . Plain  npm  is blocked on
  Windows.

  IF WINDOWS ASKS "ALLOW NODE.JS THROUGH THE FIREWALL?" - CLICK ALLOW.
  If you say no, the phone cannot reach the computer.


========================================================================
STEP 3.  OPEN THE WEBSITE
========================================================================

  Open a browser (Chrome or Edge) and go to:

         http://localhost:3010/demo

  That page has a link to everything and a list of accounts to use.

  THE FOUR DOORS:

    CUSTOMER   http://localhost:3010/search    find a part and order it
    SHOP       http://localhost:3010/partner   answer YES or NO
    RIDER      http://localhost:3010/rider     pick up and deliver
    ADMIN      http://localhost:3010/admin     see and manage everything


========================================================================
STEP 4.  SIGN IN
========================================================================

  CUSTOMER, SHOP AND RIDER:
    1. The sign-in screen shows a list of demo accounts.
    2. Tap one.
    3. The code is shown on the screen. Tap "Use it".
    That is all. No SMS comes to your phone.

  ADMIN:
    Admin uses an EMAIL and a PASSWORD, not a phone number.

      Email:     admin@partskart.local
      Password:  open the file  apps\api\.env  in Notepad.
                 It is the text after  PK_SEED_ADMIN_PASSWORD=

    5 wrong passwords lock the sign-in for 15 minutes.


========================================================================
STEP 5.  PUT THE APP ON YOUR PHONE
========================================================================

  The app file is here:

         apps\mobile\dist\PartsKart-local.apk

  1. SEND THAT FILE TO YOUR PHONE.
     Use a USB cable, Google Drive, or WhatsApp to yourself.
  2. ON THE PHONE, TAP THE FILE.
  3. Android asks "Install unknown apps?" - TAP ALLOW, then INSTALL.
  4. OPEN THE APP. It is called "Parts Kart".
  5. LOOK AT THE BOTTOM OF THE FIRST SCREEN.

         It says CONNECTED  ->  you are done. Go to STEP 6.
         It says it cannot reach the server  ->  do the fix below.

  THE FIX (TELL THE APP WHERE THE COMPUTER IS):

    a. On the computer, open a new PowerShell window.
    b. Type  ipconfig  and press ENTER.
    c. Find the part named "Wireless LAN adapter Wi-Fi".
    d. Read the line "IPv4 Address". It looks like  192.168.1.20
    e. In the app, tap "Change".
    f. Type that number, then  :3010  right after it. Example:

         192.168.1.20:3010

    g. Save. The bottom line should now say CONNECTED.

  REMEMBER: THE COMPUTER MUST BE ON, STEP 2 MUST BE RUNNING, AND THE
  PHONE MUST BE ON THE SAME WI-FI.


========================================================================
STEP 6.  TRY ONE ORDER (5 MINUTES)
========================================================================

  One phone can play the shop AND the customer.

  1. In the app, tap  I RUN A PARTS SHOP.
     Sign in as  "SRS Automobiles And Agro Spare".
  2. Go back to the first screen. Tap  FIND A PART.
  3. Under "Local build", tap  ASK THE SHOPS.
     Then tap  CHECK AVAILABILITY.
  4. THE PHONE RINGS. Tap the alert, then tap  YES.
  5. Go back to the customer side. Sign in as  "Demo Customer".
  6. Place the order.
  7. The phone rings once more: "Order confirmed, pack it".

  YOU JUST DID A FULL ORDER.


========================================================================
STEP 7.  STOP EVERYTHING
========================================================================

  1. Click the window from STEP 2.
  2. Hold  CTRL  and press  C .
  3. Done.


========================================================================
SOMETHING WENT WRONG?
========================================================================

  PROBLEM:  "npm.ps1 cannot be loaded"
  DO THIS:  Type  npm.cmd  instead of  npm .

  PROBLEM:  "Port 3010 or 8000 is in use"
  DO THIS:  It is already running in another window. Use that one,
            or close it and start again.

  PROBLEM:  A page says "The Parts Kart API is not running"
  DO THIS:  Check that Docker Desktop is open.
            Then do STEP 2 again.

  PROBLEM:  Cannot sign in to Admin
  DO THIS:  Use the EMAIL and PASSWORD from STEP 4, not a phone number.

  PROBLEM:  The app cannot reach the server
  DO THIS:  Check these three things, then do "THE FIX" in STEP 5:
              - Is the phone on the SAME WI-FI as the computer?
              - Is the window from STEP 2 still open?
              - Did you click ALLOW on the firewall question?

  PROBLEM:  No ping comes to the shop
  DO THIS:  The shop must be switched to OPEN (top of the shop screen).
            Use the "Ask the shops" button from STEP 6 to be sure.

  PROBLEM:  The ping comes but makes no sound
  DO THIS:  In the app, open the SHOP tab.
            Switch on "Ring and vibrate until I answer".
            Turn the phone volume up.

  PROBLEM:  You were signed out
  DO THIS:  The demo data was reset. Sign in again.


========================================================================
GOOD TO KNOW
========================================================================

  - THE PHONE ONLY RINGS WHILE THE APP IS OPEN.
    Ringing with the app closed is not set up in this build.

  - AUTOPILOT: demo shops and riders answer by themselves, so one
    person can watch a whole order. A shop YOU are signed in to waits
    for YOU.

  - THIS APP FILE IS FOR TESTING ONLY.
    It cannot be put on the Google Play Store.

  - PIN CODES TO TRY:  572101  or  572106  (Tumakuru).


========================================================================
WHERE THINGS ARE
========================================================================

  README.txt        this file
  HOW-TO-USE.md     the long guide, with every detail
  apps\api\         the server
  apps\web\         the website
  apps\mobile\      the phone app
  apps\mobile\dist\ the app file for your phone (PartsKart-local.apk)
  docs\             the plan, and what is done and not done

========================================================================
                                THE END
========================================================================
