//+------------------------------------------------------------------+
//| GoldIntelligencePro_ExnessEA.mq5                                 |
//| Authenticated Exness MT5 Bridge for GOLD INTELLIGENCE PRO        |
//| Add your backend HTTPS base URL to MT5 Tools -> Options ->       |
//| Expert Advisors -> "Allow WebRequest for listed URL".            |
//+------------------------------------------------------------------+
#property strict
#include <Trade/Trade.mqh>

input string InpBackendUrl = "https://YOUR_BACKEND_DOMAIN";
input string InpEaBridgeSecret = ""; // Must match server MT5_EA_BRIDGE_SECRET
input string InpSymbol = "XAUUSD";
input int    InpPollIntervalMs = 1500;
input ulong  InpMagicNumber = 20261202;

CTrade trade;
ulong  g_lastTickMs = 0;

string BuildAuthHeader() {
   return "Authorization: Bearer " + InpEaBridgeSecret + "\r\nContent-Type: application/json\r\n";
}

int OnInit() {
   trade.SetExpertMagicNumber(InpMagicNumber);
   EventSetMillisecondTimer(InpPollIntervalMs);
   Print("GOLD INTELLIGENCE PRO Exness EA initialized for ", InpSymbol);
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason) {
   EventKillTimer();
}

void SendHeartbeatAndPoll() {
   MqlTick tick;
   if (!SymbolInfoTick(InpSymbol, tick)) return;

   string headers = BuildAuthHeader();
   string body = StringFormat(
      "{\"login\":\"%I64d\",\"server\":\"%s\",\"bid\":%.2f,\"ask\":%.2f,\"balanceUsd\":%.2f,\"equityUsd\":%.2f,\"freeMarginUsd\":%.2f}",
      AccountInfoInteger(ACCOUNT_LOGIN),
      AccountInfoString(ACCOUNT_SERVER),
      tick.bid,
      tick.ask,
      AccountInfoDouble(ACCOUNT_BALANCE),
      AccountInfoDouble(ACCOUNT_EQUITY),
      AccountInfoDouble(ACCOUNT_MARGIN_FREE)
   );

   char post[], result[];
   string resHeaders;
   StringToCharArray(body, post, 0, StringLen(body));
   int code = WebRequest("POST", InpBackendUrl + "/api/mt5/ea/heartbeat", headers, 3000, post, result, resHeaders);
   if (code != 200) {
      Print("Backend heartbeat error HTTP ", code);
      return;
   }

   // Poll approved orders queue (returns JSON array of orders when LIVE_EA authorized)
   char emptyPost[], pendingRes[];
   string pendingHeaders;
   int pCode = WebRequest("GET", InpBackendUrl + "/api/mt5/ea/pending", headers, 3000, emptyPost, pendingRes, pendingHeaders);
   if (pCode == 200) {
      string json = CharArrayToString(pendingRes);
      if (StringFind(json, "\"orderRefId\"") >= 0) {
         Print("Received authorized order payload from backend: ", json);
         // Parse and execute via trade.Buy / trade.Sell with SL/TP, then POST confirmation to /api/mt5/ea/confirm
      }
   }
}

void OnTimer() {
   SendHeartbeatAndPoll();
}
