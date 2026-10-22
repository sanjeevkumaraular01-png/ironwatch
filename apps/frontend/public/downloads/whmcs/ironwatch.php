<?php
/**
 * Webyne IronWatch provisioning module for WHMCS (dedicated servers).
 *
 * Install: copy this file to <whmcs>/modules/servers/ironwatch/ironwatch.php
 *
 * Server (System Settings → Servers → Add New Server, module "IronWatch"):
 *   Hostname    your IronWatch address, e.g. ironwatch.example.com or 163.227.190.66:8443
 *   Password    an IronWatch API key (Integrations → New API key, all five permissions, limited to this WHMCS IP)
 *   Secure      ticked (HTTPS)
 *   Access Hash optional, only for a self-signed IronWatch certificate: its public-key pin "sha256//BASE64="
 *               (see docs/WHMCS.md for the openssl command). The connection is then trusted only for that exact key.
 *
 * Product: module "IronWatch", and a custom field named exactly "IronWatch Server ID" (admin only), where each
 * order gets the server's ID from the IronWatch asset page. Without it the module looks the server up by the
 * service's dedicated IP.
 *
 * The client never sees the BMC address or password; power and console go through IronWatch, which logs every action.
 */

if (!defined('WHMCS')) {
    die('This file cannot be accessed directly');
}

function ironwatch_MetaData()
{
    return [
        'DisplayName' => 'IronWatch (Webyne)',
        'APIVersion' => '1.1',
        'RequiresServer' => true,
        'DefaultSSLPort' => '443',
        'ServiceSingleSignOnLabel' => 'Open server panel',
        'AdminSingleSignOnLabel' => 'Open client\'s server panel',
    ];
}

function ironwatch_ConfigOptions()
{
    return [
        'Power off on suspend' => ['Type' => 'yesno', 'Description' => 'Switch the server off when the service is suspended'],
        'Power off on terminate' => ['Type' => 'yesno', 'Description' => 'Switch the server off when the service is terminated'],
        'Client power control' => ['Type' => 'yesno', 'Default' => 'on', 'Description' => 'Power on, off and restart buttons in the client area'],
        'Client console' => ['Type' => 'yesno', 'Default' => 'on', 'Description' => 'Open console button (5-minute browser console)'],
    ];
}

/* ───────────────────────── HTTP ───────────────────────── */

function ironwatch_baseUrl(array $params)
{
    $host = trim($params['serverhostname'] ?: $params['serverip']);
    $host = preg_replace('#^https?://#i', '', $host);
    $host = rtrim($host, '/');
    if (!empty($params['serverport']) && strpos(explode('/', $host)[0], ':') === false) {
        $parts = explode('/', $host, 2);
        $host = $parts[0] . ':' . (int) $params['serverport'] . (isset($parts[1]) ? '/' . $parts[1] : '');
    }
    if (strpos($host, '/api/v1') === false) {
        $host .= '/api/v1';
    }
    $scheme = (!isset($params['serversecure']) || $params['serversecure']) ? 'https' : 'http';
    return $scheme . '://' . $host;
}

/**
 * Calls the IronWatch integration API. Returns the decoded "data" or throws an Exception with IronWatch's message.
 */
function ironwatch_call(array $params, $method, $path, array $body = null, $timeout = 100)
{
    $key = $params['serverpassword'];
    if (!preg_match('/^iwk_[A-Za-z0-9]{12}_[A-Za-z0-9]{40}$/', (string) $key)) {
        throw new Exception('The server password must be an IronWatch API key (iwk_...)');
    }
    $url = ironwatch_baseUrl($params) . $path;
    $ch = curl_init($url);
    $headers = ['Accept: application/json', 'X-API-Key: ' . $key, 'User-Agent: IronWatch-WHMCS/1.0'];
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
    ]);
    $pin = trim((string) ($params['serveraccesshash'] ?? ''));
    if ($pin !== '') {
        if (!preg_match('#^sha256//[A-Za-z0-9+/=]{43,44}$#', $pin)) {
            throw new Exception('Access Hash must be a public-key pin like sha256//BASE64= or empty');
        }
        // Self-signed IronWatch: trust exactly this public key instead of a certificate authority
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);
        curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 0);
        curl_setopt($ch, CURLOPT_PINNEDPUBLICKEY, $pin);
    }
    $raw = curl_exec($ch);
    $err = curl_error($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    $json = is_string($raw) ? json_decode($raw, true) : null;
    logModuleCall('ironwatch', $method . ' ' . $path, $body, $raw, $json, [$key]);

    if ($raw === false) {
        throw new Exception('Could not reach IronWatch: ' . $err);
    }
    if ($status < 200 || $status >= 300) {
        $msg = is_array($json) && isset($json['message']) ? $json['message'] : 'HTTP ' . $status;
        if (is_array($msg)) {
            $msg = implode(', ', $msg);
        }
        throw new Exception('IronWatch: ' . $msg);
    }
    return is_array($json) && array_key_exists('data', $json) ? $json['data'] : $json;
}

/** The IronWatch server of this service: the custom field, else a lookup by the dedicated IP. */
function ironwatch_serverId(array $params)
{
    $id = trim((string) ($params['customfields']['IronWatch Server ID'] ?? ''));
    if ($id !== '') {
        if (!preg_match('/^[A-Za-z0-9_-]{8,40}$/', $id)) {
            throw new Exception('"IronWatch Server ID" does not look like an IronWatch ID');
        }
        return $id;
    }
    $ip = trim((string) ($params['dedicatedip'] ?? ''));
    if ($ip !== '') {
        $found = ironwatch_call($params, 'GET', '/integrations/servers?ip=' . rawurlencode($ip));
        if (is_array($found) && count($found) === 1) {
            return $found[0]['id'];
        }
    }
    throw new Exception('Fill in the service\'s "IronWatch Server ID" field (shown on the IronWatch asset page)');
}

function ironwatch_clientName(array $params)
{
    $c = $params['clientsdetails'] ?? [];
    $name = trim((string) ($c['companyname'] ?? ''));
    if ($name === '') {
        $name = trim(($c['firstname'] ?? '') . ' ' . ($c['lastname'] ?? ''));
    }
    return $name !== '' ? $name : 'WHMCS client ' . $params['userid'];
}

function ironwatch_try(callable $fn)
{
    try {
        $fn();
        return 'success';
    } catch (Exception $e) {
        return $e->getMessage();
    }
}

/* ───────────────────────── Provisioning ───────────────────────── */

function ironwatch_TestConnection(array $params)
{
    try {
        $r = ironwatch_call($params, 'GET', '/integrations/ping', null, 20);
        $need = ['servers:read', 'power', 'console', 'provision', 'sso'];
        $missing = array_diff($need, $r['scopes'] ?? []);
        if ($missing) {
            return ['success' => false, 'error' => 'Connected to ' . $r['organization'] . ', but the key lacks: ' . implode(', ', $missing)];
        }
        return ['success' => true, 'error' => ''];
    } catch (Exception $e) {
        return ['success' => false, 'error' => $e->getMessage()];
    }
}

function ironwatch_CreateAccount(array $params)
{
    return ironwatch_try(function () use ($params) {
        ironwatch_call($params, 'POST', '/integrations/provision', [
            'serverId' => ironwatch_serverId($params),
            'clientId' => (string) $params['userid'],
            'name' => mb_substr(ironwatch_clientName($params), 0, 120),
            'email' => $params['clientsdetails']['email'] ?? null,
            // Links the IronWatch order to this WHMCS service
            'serviceRef' => (string) $params['serviceid'],
        ]);
    });
}

function ironwatch_SuspendAccount(array $params)
{
    return ironwatch_try(function () use ($params) {
        ironwatch_call($params, 'POST', '/integrations/servers/' . rawurlencode(ironwatch_serverId($params)) . '/suspend', [
            'reason' => mb_substr((string) ($params['suspendreason'] ?: 'Suspended by billing'), 0, 200),
            'powerOff' => $params['configoption1'] === 'on',
        ]);
    });
}

function ironwatch_UnsuspendAccount(array $params)
{
    return ironwatch_try(function () use ($params) {
        ironwatch_call($params, 'POST', '/integrations/servers/' . rawurlencode(ironwatch_serverId($params)) . '/unsuspend', []);
    });
}

function ironwatch_TerminateAccount(array $params)
{
    return ironwatch_try(function () use ($params) {
        ironwatch_call($params, 'POST', '/integrations/servers/' . rawurlencode(ironwatch_serverId($params)) . '/terminate', [
            'powerOff' => $params['configoption2'] === 'on',
        ]);
    });
}

/* ───────────────────────── Power and console ───────────────────────── */

function ironwatch_power(array $params, $action)
{
    return ironwatch_try(function () use ($params, $action) {
        ironwatch_call($params, 'POST', '/integrations/servers/' . rawurlencode(ironwatch_serverId($params)) . '/power', ['action' => $action]);
    });
}

function ironwatch_PowerOn(array $params)
{
    return ironwatch_power($params, 'on');
}

function ironwatch_PowerOff(array $params)
{
    return ironwatch_power($params, 'off');
}

function ironwatch_Restart(array $params)
{
    return ironwatch_power($params, 'restart');
}

/** Opens a 5-minute console: redirects the browser to the one-time IronWatch console link. */
function ironwatch_Console(array $params)
{
    try {
        $r = ironwatch_call($params, 'POST', '/integrations/servers/' . rawurlencode(ironwatch_serverId($params)) . '/console', []);
        if (empty($r['url']) || !preg_match('#^https?://#', $r['url'])) {
            return 'IronWatch did not return a console link';
        }
        header('Location: ' . $r['url']);
        exit;
    } catch (Exception $e) {
        return $e->getMessage();
    }
}

function ironwatch_ClientAreaCustomButtonArray(array $params)
{
    $buttons = [];
    if ($params['configoption3'] === 'on') {
        $buttons['Power On'] = 'PowerOn';
        $buttons['Restart'] = 'Restart';
        $buttons['Power Off'] = 'PowerOff';
    }
    if ($params['configoption4'] === 'on') {
        $buttons['Open Console (5 min)'] = 'Console';
    }
    return $buttons;
}

function ironwatch_AdminCustomButtonArray()
{
    return ['Power On' => 'PowerOn', 'Restart' => 'Restart', 'Power Off' => 'PowerOff'];
}

/* ───────────────────────── Sign-in and information ───────────────────────── */

/** "Open server panel": a one-time, 60-second sign-in link to the IronWatch customer portal. */
function ironwatch_ServiceSingleSignOn(array $params)
{
    try {
        $r = ironwatch_call($params, 'POST', '/integrations/sso', [
            'clientId' => (string) $params['userid'],
            'email' => $params['clientsdetails']['email'],
            'name' => mb_substr(trim(($params['clientsdetails']['firstname'] ?? '') . ' ' . ($params['clientsdetails']['lastname'] ?? '')), 0, 120),
        ], 30);
        return ['success' => true, 'redirectTo' => $r['url']];
    } catch (Exception $e) {
        return ['success' => false, 'errorMsg' => $e->getMessage()];
    }
}

function ironwatch_AdminSingleSignOn(array $params)
{
    return ironwatch_ServiceSingleSignOn($params);
}

function ironwatch_ClientArea(array $params)
{
    $h = function ($s) {
        return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8');
    };
    try {
        $id = ironwatch_serverId($params);
        $s = ironwatch_call($params, 'GET', '/integrations/servers/' . rawurlencode($id), null, 20);
        $month = gmdate('Y-m', time() + 19800); // Indian month
        $u = null;
        try {
            $u = ironwatch_call($params, 'GET', '/integrations/servers/' . rawurlencode($id) . '/uptime?month=' . $month, null, 20);
        } catch (Exception $e) {
            $u = null;
        }
        $status = ucfirst(strtolower($s['status'] ?? 'unknown'));
        $html = '<div class="ironwatch-panel" style="text-align:left">';
        if (!empty($s['suspendedAt'])) {
            $html .= '<div class="alert alert-warning">This server is suspended. Power and console come back once the suspension is lifted.</div>';
        }
        $html .= '<table class="table table-sm"><tbody>';
        $html .= '<tr><th>Server</th><td>' . $h($s['hostname']) . '</td></tr>';
        $html .= '<tr><th>Status</th><td>' . $h($status) . '</td></tr>';
        $html .= '<tr><th>Hardware</th><td>' . $h(trim(($s['vendor'] ?? '') . ' ' . ($s['model'] ?? ''))) . '</td></tr>';
        $html .= '<tr><th>IP address</th><td>' . $h($s['ipAddress'] ?? '') . '</td></tr>';
        if ($u && $u['percent'] !== null) {
            $html .= '<tr><th>Uptime this month</th><td>' . $h(number_format($u['percent'], 3)) . '%</td></tr>';
        }
        $html .= '</tbody></table></div>';
        return $html;
    } catch (Exception $e) {
        return '<div class="alert alert-info">Server details are not available right now.</div>';
    }
}

function ironwatch_AdminServicesTabFields(array $params)
{
    try {
        $id = ironwatch_serverId($params);
        $s = ironwatch_call($params, 'GET', '/integrations/servers/' . rawurlencode($id), null, 20);
        $p = ironwatch_call($params, 'GET', '/integrations/servers/' . rawurlencode($id) . '/power', null, 60);
        $h = function ($v) {
            return htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8');
        };
        return [
            'IronWatch server' => $h($s['hostname']) . ' (' . $h($s['serialNumber'] ?? 'no serial') . ')',
            'IronWatch status' => $h($s['status']) . (!empty($s['suspendedAt']) ? ' · suspended: ' . $h($s['suspendReason']) : ''),
            'Power' => $h($p['powerState'] ?? 'unknown'),
            'Customer in IronWatch' => $h($s['customer']['name'] ?? 'not assigned'),
        ];
    } catch (Exception $e) {
        return ['IronWatch' => htmlspecialchars($e->getMessage(), ENT_QUOTES, 'UTF-8')];
    }
}
