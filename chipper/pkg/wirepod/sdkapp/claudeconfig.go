package sdkapp

// 1.6-claude firmware settings. The robot keeps them in its own 1.6-claude.json and describes
// them (key, type, title, help, value...) through the ClaudeConfigShow console function on
// http://<robot>:8888/consolefunccall; ClaudeConfigSet changes one. This passes them through,
// so the settings page can build its controls from whatever the robot's firmware offers.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/kercre123/wire-pod/chipper/pkg/vars"
)

const (
	claudeConfigPrefix = "1.6-claude: "
	claudeConfigError  = "1.6-claude-error: "
	claudeConfigDone   = "1.6-claude-done: "
)

func claudeConfigReply(w http.ResponseWriter, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func claudeConfigFail(w http.ResponseWriter, msg string) {
	claudeConfigReply(w, map[string]string{"error": msg})
}

// GET or POST /api-sdk/claude_config?serial=<esn>               all settings
//             /api-sdk/claude_config?serial=<esn>&key=<k>&value=<json>  set one, e.g. value=true
//                                                       (value=null: back to its default)
//             /api-sdk/claude_config?serial=<esn>&action=<k>  run one, e.g. action=gatherNow
// Replies with the robot's description, {"file":..., "settings":[...], "actions":[...]}, with
// {"done": "<message>"} for an action, or {"error": "..."}.
func claudeConfigHandler(w http.ResponseWriter, r *http.Request) {
	esn := strings.ToLower(strings.TrimSpace(r.FormValue("serial")))
	key := strings.TrimSpace(r.FormValue("key"))
	action := strings.TrimSpace(r.FormValue("action"))
	ip := ""
	for _, bot := range vars.GetBotInfo().Robots {
		if strings.ToLower(bot.Esn) == esn {
			ip = vars.HostOnly(bot.IPAddress)
		}
	}
	if ip == "" {
		claudeConfigFail(w, "unknown robot")
		return
	}

	// The robot's web server only finds the function when "func" comes first, so build the
	// body by hand (url.Values.Encode sorts the keys, putting "args" first).
	body := "func=ClaudeConfigShow"
	if action != "" {
		if strings.ContainsAny(action, " \t\n+") {
			claudeConfigFail(w, "bad action")
			return
		}
		body = "func=ClaudeConfigRun&args=" + action
	} else if key != "" {
		if strings.ContainsAny(key, " \t\n") {
			claudeConfigFail(w, "bad key")
			return
		}
		var v interface{}
		if err := json.Unmarshal([]byte(r.FormValue("value")), &v); err != nil {
			claudeConfigFail(w, "value isn't JSON")
			return
		}
		compact, _ := json.Marshal(v)
		body = "func=ClaudeConfigSet&args=" + consoleArgEscape(key) + "+" + consoleArgEscape(consoleJSON(string(compact)))
	}

	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Post("http://"+net.JoinHostPort(ip, "8888")+"/consolefunccall",
		"application/x-www-form-urlencoded", strings.NewReader(body))
	if err != nil {
		claudeConfigFail(w, "robot didn't answer ("+err.Error()+")")
		return
	}
	defer resp.Body.Close()
	reply, _ := io.ReadAll(io.LimitReader(resp.Body, 256*1024))

	if i := bytes.Index(reply, []byte(claudeConfigError)); i >= 0 {
		msg := string(reply[i+len(claudeConfigError):])
		if j := strings.IndexAny(msg, "<\n"); j >= 0 {
			msg = msg[:j]
		}
		claudeConfigFail(w, strings.TrimSpace(msg))
		return
	}
	if i := bytes.Index(reply, []byte(claudeConfigDone)); i >= 0 {
		msg := string(reply[i+len(claudeConfigDone):])
		if j := strings.IndexAny(msg, "<\n"); j >= 0 {
			msg = msg[:j]
		}
		claudeConfigReply(w, map[string]string{"done": strings.TrimSpace(msg)})
		return
	}
	i := bytes.Index(reply, []byte(claudeConfigPrefix))
	if i < 0 {
		claudeConfigFail(w, "this robot's firmware has no 1.6-claude settings")
		return
	}
	var desc json.RawMessage
	if err := json.NewDecoder(bytes.NewReader(reply[i+len(claudeConfigPrefix):])).Decode(&desc); err != nil {
		claudeConfigFail(w, fmt.Sprintf("robot's reply didn't parse (%v)", err))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(desc)
}

// consoleJSON rewrites compact JSON so it survives as one console argument: console arguments
// are split on spaces, and the robot's web server turns \" into ", so inside strings spaces,
// quotes and backslashes become \u escapes. Outside strings compact JSON has none of them.
func consoleJSON(compact string) string {
	var b strings.Builder
	inString, escaped := false, false
	for _, c := range compact {
		switch {
		case escaped:
			escaped = false
			switch c {
			case '"':
				b.WriteString(`\u0022`)
			case '\\':
				b.WriteString(`\u005c`)
			default:
				b.WriteRune('\\')
				b.WriteRune(c)
			}
		case inString && c == '\\':
			escaped = true
		case inString && c == '"':
			inString = false
			b.WriteRune(c)
		case inString && c == ' ':
			b.WriteString(`\u0020`)
		default:
			if c == '"' {
				inString = true
			}
			b.WriteRune(c)
		}
	}
	return b.String()
}

// consoleArgEscape keeps "+" from turning into a space: the robot's web server doesn't
// %-decode console arguments, it only turns "+" into " " and "\+" into "+".
func consoleArgEscape(s string) string {
	return strings.ReplaceAll(s, "+", `\+`)
}
