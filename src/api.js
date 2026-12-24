// Consolidated API module
import { da } from 'intl-tel-input/i18n';
import { supabase } from './config/supabase';
import { ENCRYPTION_KEY, STORAGE_KEYS } from './constants';




const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'https://postgresql-restless-waterfall-2105.fly.dev').replace(/\/$/, '');
export const API_URLS = {
  employee: `${API_BASE}/employee`,
  company: `${API_BASE}/company`,
  customer: `${API_BASE}/customer`,
  device: `${API_BASE}/device`,
  loginCheck: `${API_BASE}/employee/login_check`,
  signUp: `${API_BASE}/auth/sign_up`
};

// HTTP client with request deduplication and caching
const pendingRequests = new Map();
const requestCache = new Map();
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes cache for GET requests

const getCurrentAccessToken = async () => {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      localStorage.setItem("access_token", session.access_token);
      return session.access_token;
    }
  } catch (error) {
    console.warn("Unable to restore Supabase session", error);
  }
  // Fall back to stored token rather than deleting it — avoids sending no auth on temporary Supabase unavailability
  return localStorage.getItem("access_token") || null;
};

// Clear API cache - useful after login/logout or when data changes
export const clearApiCache = () => {
  requestCache.clear();
  pendingRequests.clear();
};

const api = {
  async request(url, options = {}) {
    const method = options.method || 'GET';
    const requestKey = `${method}-${url}-${JSON.stringify(options.body || {})}`;
    
    // For GET requests, check cache first
    if (method === 'GET') {
      const cached = requestCache.get(requestKey);
      if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
        return cached.data;
      }
    }
    
    // If this exact request is already pending, return the existing promise
    if (pendingRequests.has(requestKey)) {
      return pendingRequests.get(requestKey);
    }
    
    const requestPromise = (async () => {
      try {
        const authToken = await getCurrentAccessToken();
        const headers = { 'Content-Type': 'application/json' };
        if (authToken) {
          headers['Authorization'] = `Bearer ${authToken}`;
        }
        const companyContext = localStorage.getItem(STORAGE_KEYS.COMPANY_ID);
        if (companyContext) {
          headers['X-Company-Context'] = companyContext;
        }
        
        const response = await fetch(url, {
          ...options,
          headers: {
            ...headers,
            ...(options.headers || {})
          }
        });
        
        if (!response.ok) {
          // Try to get error details from response
          const errorData = await response.json().catch(() => ({}));
          const errorMsg = errorData.detail || errorData.error || `HTTP ${response.status}`;
          
          // Handle specific HTTP status codes that might indicate account deletion
          if (response.status === 404 || errorMsg.toLowerCase().includes('not found')) {
            throw new Error('Account not found - may have been deleted');
          }
          if (response.status === 403) {
            throw new Error('Access denied - account may be inactive or deleted');
          }
          
          throw new Error(errorMsg);
        }
        
        const data = await response.json();
        
        // Cache GET requests
        if (method === 'GET') {
          requestCache.set(requestKey, {
            data,
            timestamp: Date.now()
          });
        }
        
        return data;
      } catch (error) {
        console.error('API Error:', error);
        throw error;
      } finally {
        // Remove from pending requests when done
        pendingRequests.delete(requestKey);
      }
    })();
    
    // Store the promise to prevent duplicate requests
    pendingRequests.set(requestKey, requestPromise);
    
    return requestPromise;
  },
  get: (url) => api.request(url),
  post: (url, data) => api.request(url, { method: 'POST', body: JSON.stringify(data) }),
  put: (url, data) => api.request(url, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (url) => api.request(url, { method: 'DELETE' })
};

// Encryption utilities
export const generateRandomBytes = (length) => {
  const randomValues = new Uint8Array(length);
  window.crypto.getRandomValues(randomValues);
  return randomValues;
};

export const encrypt = async (data, key) => {
  const dataBuffer = new TextEncoder().encode(data);
  const algorithm = { name: 'AES-GCM', iv: generateRandomBytes(12) };
  const importedKey = await window.crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['encrypt']);
  const encryptedData = await window.crypto.subtle.encrypt(algorithm, importedKey, dataBuffer);
  const iv = algorithm.iv;
  const encryptedDataWithIV = new Uint8Array(iv.byteLength + encryptedData.byteLength);
  encryptedDataWithIV.set(iv);
  encryptedDataWithIV.set(new Uint8Array(encryptedData), iv.byteLength);
  return btoa(String.fromCharCode(...new Uint8Array(encryptedDataWithIV)));
};

export const decrypt = async (encryptedDataWithIV, key) => {
  const buffer = new Uint8Array(atob(encryptedDataWithIV).split('').map(char => char.charCodeAt(0)));
  const iv = buffer.slice(0, 12);
  const encryptedData = buffer.slice(12);
  const algorithm = { name: 'AES-GCM', iv: iv };
  const importedKey = await window.crypto.subtle.importKey('raw', key, algorithm, false, ['decrypt']);
  const decryptedData = await window.crypto.subtle.decrypt(algorithm, importedKey, encryptedData);
  return new TextDecoder().decode(decryptedData);
};

// Auth functions
export const loginCheck = async (username, password) => {
  try {
    const data = await api.get(`${API_BASE}/company/getuser/${username}`);
    const decryptPassword = await decrypt(data.Password, ENCRYPTION_KEY);
    const companyID = data.CID;
    

    localStorage.setItem(STORAGE_KEYS.COMPANY_ID, companyID);
    localStorage.setItem(STORAGE_KEYS.COMPANY_NAME, data.company_name);
    localStorage.setItem(STORAGE_KEYS.COMPANY_LOGO, data.company_logo);
    localStorage.setItem('companyLogo', data.company_logo);
    localStorage.setItem(STORAGE_KEYS.COMPANY_ADDRESS1, data.company_address_line1);
    localStorage.setItem(STORAGE_KEYS.REPORT_TYPE, data.report_type);
    localStorage.setItem(STORAGE_KEYS.ADMIN_TYPE, data.admin_type);
    localStorage.setItem('passwordDecryptedValue', decryptPassword);
    localStorage.setItem("primaryColor", data.primary_color || "");
    localStorage.setItem("secondaryColor", data.secondary_color || "");
    localStorage.setItem("isEmployeeTypeSelectionEnabled", data.is_employee_type_selection_enabled != null ? String(data.is_employee_type_selection_enabled) : "");

    return data.UserName === username && decryptPassword === password;
  } catch (error) {
    console.error('Login check error:', error);
    return false;
  }
};

export const loginWithEmail = async (email, password) => {
  const response = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw Object.assign(new Error(err.detail || 'Login failed'), { status: response.status });
  }
  return response.json();
};

export const googleSignInCheck = async (email) => {
  try {
    const data = await api.get(`${API_BASE}/employee/login_check/${email}`);

    // Check if response contains error details (even with 200 status)
    if (data.detail || data.error) {
      const errorMsg = data.detail || data.error || '';
      // Check if error indicates account deletion/not found
      if (typeof errorMsg === 'string' && (errorMsg.toLowerCase().includes('not found') ||
          errorMsg.toLowerCase().includes('deleted') ||
          errorMsg.toLowerCase().includes('inactive'))) {
        return { success: false, error: errorMsg, deleted: true };
      }
      return { success: false, error: errorMsg };
    }

    const adminTypeValue = data.admin_type?.toString().toLowerCase();

    // Backend already validates access — only guard against a missing/unknown role
    if (!adminTypeValue) {
      return { success: false, error: 'Access denied.' };
    }

    // Handle Owner login data differently
    if (adminTypeValue === 'owner') {
      // Check for subscription validity and auto-switch if needed
      const validCompany = await handleOwnerCompanySelection(data);
      if (!validCompany) {
        return { success: false, error: 'All company subscriptions have expired. Please renew to continue.' };
      }
      storeOwnerData(data);
      const companyID = validCompany.cid;
      return { success: true, companyID };
    }

    const companyID = data.cid;
    
    // Check subscription status for non-owner users
    const subscriptionStatus = await getSubscriptionStatus(companyID);
    if (subscriptionStatus.success && subscriptionStatus.data) {
      const { is_subscription_valid, subscription_message } = subscriptionStatus.data;
      
      if (is_subscription_valid === false && 
          subscription_message && 
          subscription_message.includes('Your subscription has expired. Please renew to continue.')) {
        return { success: false, error: 'Your subscription has expired. Please renew to continue.' };
      }
    }
    const adminTypeMap = { admin: 'Admin', superadmin: 'SuperAdmin', owner: 'Owner', 'regular employee': 'Employee' };
    const properCaseAdminType = adminTypeMap[adminTypeValue] || adminTypeValue;
    localStorage.setItem("companyLogo", data.company_logo);
   

    const storeData = {
      [STORAGE_KEYS.COMPANY_ID]: companyID,
      [STORAGE_KEYS.COMPANY_NAME]: data.company_name,
      [STORAGE_KEYS.COMPANY_LOGO]: data.company_logo,
      [STORAGE_KEYS.REPORT_TYPE]: data.report_type,
      [STORAGE_KEYS.ADMIN_MAIL]: data.email,
      [STORAGE_KEYS.ADMIN_TYPE]: properCaseAdminType,
      authId: data.auth_id,
      employeeId: data.emp_id,
      firstName: data.first_name,
      lastName: data.last_name,
      [STORAGE_KEYS.USER_NAME]: `${data.first_name || ''} ${data.last_name || ''}`.trim(),
      phone: data.phone_number,
      phoneNumber: data.phone_number,
      isVerified: data.is_verified,
      createdDate: data.created_date,
      [STORAGE_KEYS.NO_OF_DEVICES]: data.device_count,
      [STORAGE_KEYS.NO_OF_EMPLOYEES]: data.employee_count,
      [STORAGE_KEYS.COMPANY_ADDRESS1]: data.company_address_line1,
      [STORAGE_KEYS.COMPANY_ADDRESS2]: data.company_address_line2,
      [STORAGE_KEYS.COMPANY_CITY]: data.company_city,
      [STORAGE_KEYS.COMPANY_STATE]: data.company_state,
      [STORAGE_KEYS.COMPANY_ZIP]: data.company_zip_code,
      [STORAGE_KEYS.CUSTOMER_ZIP_CODE]: data.customer_zip_code,
      [STORAGE_KEYS.CUSTOMER_ADDRESS1]: data.customer_address_line1,
      [STORAGE_KEYS.CUSTOMER_ADDRESS2]: data.customer_address_line2,
      [STORAGE_KEYS.CUSTOMER_CITY]: data.customer_city,
      [STORAGE_KEYS.CUSTOMER_STATE]: data.customer_state,
      [STORAGE_KEYS.COMPANY_ZIP_CODE]: data.company_zip_code,
      employmentType: data.employment_type,
      last_modified_by: data.last_modified_by,
      primaryColor: data.primary_color || "",
      secondaryColor: data.secondary_color || "",
      isEmployeeTypeSelectionEnabled: data.is_employee_type_selection_enabled != null ? String(data.is_employee_type_selection_enabled) : "",

   };

    Object.entries(storeData).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        localStorage.setItem(key, value);
      }
    });

    return { success: true, companyID, userType: properCaseAdminType };
  } catch (error) {
    console.error('Google Sign-In error:', error);
    return { success: false, error: error.message };
  }
};



export const registerUser = async (signupData, companyLogoFile = null) => {
  try {
    const formData = new FormData();

    // Add signup_data as JSON string
    formData.append('signup_data', JSON.stringify(signupData));

    // Add company_logo file if provided
    if (companyLogoFile) {
      formData.append('company_logo', companyLogoFile);
    }


    const response = await fetch(`${API_URLS.signUp}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem("access_token")}` },
      body: formData
      // Note: Don't set Content-Type header - browser will set it automatically with boundary
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.detail || `HTTP ${response.status}`);
    }

    const data = await response.json();
    return { success: true, data };
  } catch (error) {
    console.error('Registration error:', error);
    return { success: false, error: error.message };
  }
};

// Employee functions
export const fetchEmployeeData = async () => {
  const company_id = localStorage.getItem(STORAGE_KEYS.COMPANY_ID);
  try {
    const data = await api.get(`${API_BASE}/employee/by-company/${company_id}`);
    localStorage.setItem(STORAGE_KEYS.ALL_ADMIN_DETAILS, JSON.stringify(data));
    return data;
  } catch (error) {
    console.error('Fetch error:', error);
    return [];
  }
};

export const createEmployeeWithData = async (employeeData) => {
  try {
    const authToken = localStorage.getItem("access_token");
    const headers = { 'Content-Type': 'application/json' };
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }
    
    const response = await fetch(`${API_BASE}/employee/create`, {
      method: 'POST',
      headers,
      body: JSON.stringify(employeeData)
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const error = new Error(errorData.detail || `HTTP ${response.status}`);
      error.detail = errorData.detail;
      error.status = response.status;
      throw error;
    }

    const result = await response.json();
    // Clear cache after successful creation to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Create employee error:', error);
    throw error;
  }
};

export const bulkUploadEmployees = async (companyId, adminType, file) => {
  try {
    const formData = new FormData();
    formData.append('company_id', companyId);
    formData.append('admin_type', adminType);
    formData.append('file', file);

    const authToken = localStorage.getItem("access_token");
    const headers = {};
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }

    const response = await fetch(`${API_BASE}/employee/bulk-upload`, {
      method: 'POST',
      headers,
      body: formData
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const err = new Error(
        (typeof errorData.detail === 'string' ? errorData.detail : errorData.detail?.message) ||
        `HTTP ${response.status}`
      );
      err.detail = errorData.detail;
      throw err;
    }

    const result = await response.json();
    // Clear cache after successful bulk upload to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Bulk upload error:', error);
    throw error;
  }
};


export const deleteEmployeeById = async (empId) => {
  try {
    const result = await api.delete(`${API_BASE}/employee/delete/${empId}/Admin`);
    // Clear cache after successful deletion to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Delete employee error:', error);
    throw error;
  }
};

// Company-scoped school mappings. The API never returns credentials or tokens.
export const getIntegrationConnections = async () => {
  const token = localStorage.getItem("access_token");
  const response = await fetch(`${API_BASE}/integration-connections`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || "Unable to load integrations");
  return data.items || [];
};

export const getSessionContext = async () => api.get(`${API_BASE}/auth/session-context`);

export const getIntegrationProviders = async () => {
  const data = await api.get(`${API_BASE}/integration-connections/providers`);
  return data.items || [];
};
const integrationWrite = async (request) => { const result = await request(); clearApiCache(); return result; };
export const createIntegrationTenantMapping = async (integrationId, payload) => integrationWrite(() =>
  api.post(`${API_BASE}/integration-connections/${integrationId}/tenants`, payload));
export const setIntegrationTenantStatus = async (integrationId, externalTenantId, status) => integrationWrite(() =>
  api.request(`${API_BASE}/integration-connections/${integrationId}/tenants/${encodeURIComponent(externalTenantId)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }));

export const fetchMyEmployeeProfile = async () => api.get(`${API_BASE}/employee/me`);

export const updateMyEmployeePin = async (pin) => {
  const result = await api.request(`${API_BASE}/employee/me/pin`, {
    method: 'PATCH',
    body: JSON.stringify({ pin })
  });
  clearApiCache();
  return result;
};

// Device functions
export const getTimeZone = async (cid) => {
  try {
    const data = await api.get(`${API_BASE}/device/get_all/${cid}`);
    const timeZone = !data.length || data.error === "No devices found !" ? "PST" : data[0]?.TimeZone || "PST";
    localStorage.setItem(STORAGE_KEYS.TIME_ZONE, timeZone);
    return timeZone;
  } catch (err) {
    console.error('Error fetching timezone:', err);
    localStorage.setItem(STORAGE_KEYS.TIME_ZONE, 'PST');
    return 'PST';
  }
};

export const fetchDevices = async (companyId) => {
  try {
    const data = await api.get(`${API_BASE}/device/get_all/${companyId}`);
    const allDevices = Array.isArray(data) ? data : [data];
    return allDevices.filter(
      device => device.device_name && device.device_name !== "Not Registered" && device.device_name.trim() !== ""
    ).map(device => ({
      id: device.device_id,
      name: device.device_name,
      DeviceID: device.device_id
    }));
  } catch (error) {
    console.error('Error fetching devices:', error);
    return [];
  }
};

// Helper function to transform API response from snake_case to PascalCase
const transformReportRecord = (record) => {
  if (!record) return record;

  return {
    Pin: record.pin,
    Name: record.name,
    Type: record.type,
    EmpID: record.emp_id,
    CheckInTime: record.check_in_time,
    CheckOutTime: record.check_out_time,
    TimeWorked: record.time_worked,
    DeviceID: record.device_id,
    CheckInSnap: record.check_in_snap,
    CheckOutSnap: record.check_out_snap,
    RecordID: record.record_id,
    // Keep snake_case versions for modal compatibility
    check_in_time: record.check_in_time,
    check_out_time: record.check_out_time,
    check_in_snap: record.check_in_snap,
    check_out_snap: record.check_out_snap,
    record_id: record.record_id,
    email: record.email,
    date: record.date,
    c_id: record.c_id,
    last_modified_by: record.last_modified_by,
    pin: record.pin,
    name: record.name,
    type: record.type,
    emp_id: record.emp_id,
    device_id: record.device_id,
    // Keep any other fields as-is
    ...Object.keys(record).reduce((acc, key) => {
      if (!['pin', 'name', 'type', 'emp_id', 'check_in_time', 'check_out_time', 'time_worked', 'device_id', 'check_in_snap', 'check_out_snap', 'record_id', 'email', 'date', 'c_id', 'last_modified_by'].includes(key)) {
        acc[key] = record[key];
      }
      return acc;
    }, {})
  };
};

// Report functions
export const fetchDailyReport = async (companyId, date) => {
  try {
    const data = await api.get(`${API_BASE}/dailyreport/get_date_base_data/${companyId}/${date}`);
    const records = Array.isArray(data) ? data : [];
    return records.map(transformReportRecord);
  } catch (error) {
    console.error('Error fetching daily report:', error);
    return [];
  }
};

// Helper function to transform payload to backend's snake_case format
const transformDailyReportPayload = (entryData) => {
  return {
    c_id: entryData.CID,
    emp_id: entryData.EmpID,
    type_id: entryData.TypeID,
    check_in_snap: entryData.CheckInSnap || null,
    check_in_time: entryData.CheckInTime,
    check_out_snap: entryData.CheckOutSnap || null,
    check_out_time: entryData.CheckOutTime || null,
    time_worked: entryData.TimeWorked,
    date: entryData.Date || null,
    last_modified_by: entryData.LastModifiedBy
  };
};

export const createDailyReportEntry = async (entryData) => {
  try {
    const transformedPayload = transformDailyReportPayload(entryData);
    return await api.post(`${API_BASE}/dailyreport/create`, transformedPayload);
  } catch (error) {
    console.error('Error creating daily report entry:', error);
    throw error;
  }
};

export const updateDailyReportEntry = async (empId, cid, checkinTime, updateData) => {
  try {
    return await api.put(`${API_BASE}/dailyreport/update/${empId}/${cid}/${encodeURIComponent(checkinTime)}`, updateData);
  } catch (error) {
    console.error('Error updating daily report entry:', error);
    throw error;
  }
};

export const correctDailyReportEntry = async (empId, cid, originalCheckinTime, reportData) => {
  try {
    const result = await api.request(
      `${API_BASE}/dailyreport/correct/${empId}/${cid}/${encodeURIComponent(originalCheckinTime)}`,
      { method: 'PATCH', body: JSON.stringify(reportData) }
    );
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error correcting daily report:', error);
    throw error;
  }
};

export const deleteDailyReportEntry = async (empId, cid, checkinTime) => {
  try {
    const result = await api.delete(`${API_BASE}/dailyreport/delete/${empId}/${cid}/${encodeURIComponent(checkinTime)}`);
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error deleting daily report:', error);
    throw error;
  }
};

export const processPendingCheckout = async (cid) => {
  try {
    const data = await api.get(`${API_BASE}/dailyreport/pending_checkout/${cid}`);
    const records = Array.isArray(data) ? data : [];
    return records.map(transformReportRecord);
  } catch (error) {
    console.error('Error processing pending checkout:', error);
    throw error;
  }
};

export const fetchDateRangeReport = async (companyId, startDate, endDate) => {
  try {
    const data = await api.get(`${API_BASE}/dailyreport/date_range_report_get/${companyId}/${startDate}/${endDate}`);
    const records = Array.isArray(data) ? data : [];
    return records.map(transformReportRecord);
  } catch (error) {
    console.error('Error fetching date range report:', error);
    return [];
  }
};

export const fetchMyDailyReport = async (date) => {
  const data = await api.get(`${API_BASE}/dailyreport/me/date/${date}`);
  return (Array.isArray(data) ? data : []).map(transformReportRecord);
};

export const fetchMyDateRangeReport = async (startDate, endDate) => {
  const data = await api.get(`${API_BASE}/dailyreport/me/date-range/${startDate}/${endDate}`);
  return (Array.isArray(data) ? data : []).map(transformReportRecord);
};

export const fetchMyPendingCheckouts = async () => {
  const data = await api.get(`${API_BASE}/dailyreport/me/pending-checkout`);
  return (Array.isArray(data) ? data : []).map(transformReportRecord);
};

export const bulkUploadReportData = async (companyId, file) => {
  try {
    const formData = new FormData();
    formData.append('company_id', companyId);
    formData.append('last_modified_by', localStorage.getItem(STORAGE_KEYS.USER_NAME) || "Admin");
    formData.append('file', file);

    const authToken = localStorage.getItem("access_token");
    const headers = {};
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }

    const response = await fetch(`${API_BASE}/dailyreport/bulk-upload`, {
      method: 'POST',
      headers,
      body: formData
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const err = new Error(
        (typeof errorData.detail === 'string' ? errorData.detail : errorData.detail?.message) ||
        `HTTP ${response.status}`
      );
      err.detail = errorData.detail;
      throw err;
    }

    const result = await response.json();

    // Handle different response formats
    if (result.message || result.successful || result.failed) {
      return result;
    }
    
    // If response doesn't have expected structure, create one
    return {
      successful: result.success ? [{ message: result.message || 'Upload completed' }] : [],
      failed: result.success ? [] : [{ error: result.message || 'Upload failed' }],
      message: result.message || 'Upload completed'
    };
  } catch (error) {
    console.error('Bulk upload report data error:', error);
    throw error;
  }
};

export const fetchPendingCheckouts = async (companyId) => {
  try {
    const data = await api.get(`${API_BASE}/dailyreport/pending_checkout/${companyId}`);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.error('Error fetching pending checkouts:', error);
    return [];
  }
};

// Report settings functions
export const getAllReportEmails = async (companyId) => {
  try {
    return await api.get(`${API_BASE}/company-report-type/get_all_report_email/${companyId}`);
  } catch (error) {
    console.error('Error fetching report emails:', error);
    return [];
  }
};

export const createReportEmail = async (reportData) => {
  try {
    const result = await api.post(`${API_BASE}/company-report-type/create`, reportData);
    // Clear cache after successful creation to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error creating report email:', error);
    throw error;
  }
};

export const updateReportEmail = async (email, companyId, reportData) => {
  try {
    const result = await api.put(`${API_BASE}/company-report-type/update/${email}/${companyId}`, reportData);
    // Clear cache after successful update to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error updating report email:', error);
    throw error;
  }
};

export const deleteReportEmail = async (email, companyId) => {
  try {
    const result = await api.put(`${API_BASE}/company-report-type/delete/${email}/${companyId}/Admin`);
    // Clear cache after successful deletion to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error deleting report email:', error);
    throw error;
  }
};

export const createReportObject = (email, companyId, deviceId, selectedValues) => {
  const reportFlags = {
    is_daily_report_active: selectedValues.includes('Daily'),
    is_weekly_report_active: selectedValues.includes('Weekly'),
    is_bi_weekly_report_active: selectedValues.includes('Biweekly'),
    is_monthly_report_active: selectedValues.includes('Monthly'),
    is_bi_monthly_report_active: selectedValues.includes('Bimonthly')
  };
  const lastModifiedBy = localStorage.getItem(STORAGE_KEYS.USER_NAME) || "Admin";
  return {
    company_reporter_email: email,
    c_id: companyId,
    ...reportFlags,
    is_active: true,
    last_modified_by: lastModifiedBy
  };
};

// Customer functions
export const getCustomerData = async (cid) => {
  try {
    const data = await api.get(`${API_BASE}/customer/getUsingCID/${cid}`);
    const customerData = {
      customerID: data.CustomerID,
      firstName: data.FName,
      lastName: data.LName,
      address: data.Address,
      phone: data.PhoneNumber,
      phoneNumber: data.PhoneNumber,
      email: data.Email,
    };
    Object.entries(customerData).forEach(([key, value]) => {
      if (value !== undefined) localStorage.setItem(key, value);
    });
    return data;
  } catch (err) {
    console.error('Error fetching customer data:', err);
    return null;
  }
};


export const addNewCompany = async (companyData, logoFile = null) => {
  try {
    const formData = new FormData();
    
    // Add company_data as JSON string
    formData.append('company_data', JSON.stringify(companyData));
    
    // Add company_logo file if provided
    if (logoFile) {
      formData.append('company_logo', logoFile);
    }
    
    const response = await fetch(`${API_BASE}/company/create`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem("access_token")}` },
      body: formData
      // Note: Don't set Content-Type header - browser will set it automatically with boundary
    });
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.detail || `HTTP ${response.status}`);
    }
    
    const response_data = await response.json();
    
    // Extract company data from response
    const newCompany = response_data.data;
    
    // Update stored companies list with new company
    const existingCompanies = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_COMPANIES) || '[]');
    existingCompanies.push(newCompany);
    localStorage.setItem(STORAGE_KEYS.USER_COMPANIES, JSON.stringify(existingCompanies));
    
    // Refresh page to show updated company list
    window.location.reload();
    
    return response_data;
  } catch (error) {
    console.error('Error adding new company:', error);
    throw error;
  }
};

export const switchCompany = async (companyId) => {
  try {
    const companies = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_COMPANIES) || '[]');
    const selectedCompany = companies.find(company => company.cid === companyId);
    
    if (selectedCompany) {
      // Clear cached data for all companies to ensure fresh data load
      Object.keys(COMPANY_DATA_CACHE).forEach(cid => clearCompanyCache(cid));
      
      // Set the new active company
      setActiveCompany(selectedCompany);
      localStorage.setItem('lastSelectedCompany', companyId);
      
      // Refresh the page to ensure all components load with new company data
      window.location.reload();
      
      return selectedCompany;
    }
    
    throw new Error('Company not found');
  } catch (error) {
    console.error('Error switching company:', error);
    throw error;
  }
};

export const fetchMyAccess = async () => {
  return api.get(`${API_URLS.company}/my-companies`);
};

export const transferCompanyOwner = async (cid, newOwnerEmail, demoteCurrentOwnerToSuperadmin = true) => {
  return api.request(`${API_URLS.company}/${cid}/transfer-owner`, {
    method: 'POST',
    body: JSON.stringify({
      new_owner_email: newOwnerEmail,
      demote_current_owner_to_superadmin: demoteCurrentOwnerToSuperadmin
    })
  });
};

export const updateProfile = async (cid, data) => {
  const apiUrl = `${API_URLS.company}/update/${cid}`;

  try {
    // Check if data is FormData (for company update with file)
    const isFormData = data instanceof FormData;

    const response = await fetch(apiUrl, {
      method: 'PUT',
      // Don't set Content-Type for FormData - browser sets it with boundary
      headers: isFormData ? { 'Authorization': `Bearer ${localStorage.getItem("access_token")}` } : { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem("access_token")}` },
      body: isFormData ? data : JSON.stringify(data)
    });


    if (!response.ok) throw new Error(`Error: ${response.status}`);
    return await response.json();
  } catch (error) {
    console.error("Update company error:", error);
    throw error;
  }
};

export const updateEmployeeWithData = async (cid, data) => {
  const apiUrl = `${API_URLS.employee}/update/${cid}`;
  
  try {
    const response = await fetch(apiUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem("access_token")}` },
      body: JSON.stringify(data)
    });
    
    if (!response.ok) throw new Error(`Error: ${response.status}`);
    const result = await response.json();
    // Clear cache after successful update to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error("Update company error:", error);
    throw error;
  }
};





// Contact form
export const submitContactForm = async (userData) => {
  try {
    return await api.post(`${API_BASE}/web_contact_us/create`, userData);
  } catch (error) {
    console.error('Contact form submission error:', error);
    throw error;
  }
};

// Handle owner company selection with subscription validation
export const handleOwnerCompanySelection = async (ownerData) => {
  try {
    if (!ownerData.companies || ownerData.companies.length === 0) {
      return null;
    }

    // Get last selected company or default to first
    const lastSelected = localStorage.getItem('lastSelectedCompany');
    let selectedCompany = ownerData.companies.find(c => c.cid === lastSelected) || ownerData.companies[0];

    // Check subscription status for selected company
    const subscriptionStatus = await getSubscriptionStatus(selectedCompany.cid);
    
    if (subscriptionStatus.success && subscriptionStatus.data) {
      const { is_subscription_valid, subscription_message } = subscriptionStatus.data;
      
      // If subscription is invalid and message indicates expiration (handle both generic and specific messages)
      if (is_subscription_valid === false && 
          subscription_message && 
          (subscription_message.toLowerCase().includes('expired') || 
           subscription_message.includes('Your subscription has expired. Please renew to continue.'))) {
        
        console.log(`Company ${selectedCompany.company_name} subscription expired, searching for valid company...`);
        
        // Find a company with valid subscription
        for (const company of ownerData.companies) {
          if (company.cid === selectedCompany.cid) continue; // Skip current company
          
          const companySubscription = await getSubscriptionStatus(company.cid);
          if (companySubscription.success && 
              companySubscription.data && 
              companySubscription.data.is_subscription_valid !== false) {
            
            console.log(`Switching to company ${company.company_name} with valid subscription`);
            selectedCompany = company;
            localStorage.setItem('lastSelectedCompany', company.cid);
            break;
          }
        }
        
        // If no valid company found, return null
        if (selectedCompany.cid === (ownerData.companies.find(c => c.cid === lastSelected) || ownerData.companies[0]).cid) {
          console.log('No companies with valid subscriptions found');
          return null;
        }
      }
    }

    return selectedCompany;
  } catch (error) {
    console.error('Error handling owner company selection:', error);
    // Return first company as fallback
    return ownerData.companies?.[0] || null;
  }
};

// Store Owner login data
export const storeOwnerData = (ownerData) => {
  try {
    // Store admin type
    localStorage.setItem(STORAGE_KEYS.ADMIN_TYPE, ownerData.admin_type);
    
    // Store all companies data
    localStorage.setItem(STORAGE_KEYS.USER_COMPANIES, JSON.stringify(ownerData.companies));
    localStorage.setItem('companies', JSON.stringify(ownerData.companies)); // Legacy support
    
    // Store user-level data (not company-specific)
    if (ownerData.companies && ownerData.companies.length > 0) {
      const firstCompany = ownerData.companies[0];
      localStorage.setItem('auth_id', firstCompany.auth_id);
      localStorage.setItem('first_name', firstCompany.first_name);
      localStorage.setItem('last_name', firstCompany.last_name);
      localStorage.setItem('firstName', firstCompany.first_name);
      localStorage.setItem('lastName', firstCompany.last_name);
      localStorage.setItem('phone_number', firstCompany.phone_number);
      localStorage.setItem('phone', firstCompany.phone_number);
      localStorage.setItem('phoneNumber', firstCompany.phone_number);
      localStorage.setItem('is_verified', String(firstCompany.is_verified));
      localStorage.setItem('employment_type', firstCompany.employment_type);
      localStorage.setItem('employmentType', firstCompany.employment_type);
      localStorage.setItem('companyLogo', firstCompany.company_logo || '');
      localStorage.setItem(STORAGE_KEYS.USER_NAME, `${firstCompany.first_name || ''} ${firstCompany.last_name || ''}`.trim());
      
      // Set active company (will be the one selected by handleOwnerCompanySelection)
      const lastSelected = localStorage.getItem('lastSelectedCompany');
      const activeCompany = ownerData.companies.find(c => c.cid === lastSelected) || firstCompany;
      setActiveCompany(activeCompany);
    }
  } catch (error) {
    console.error('Error storing owner data:', error);
  }
};

// Set active company data in localStorage
export const setActiveCompany = (company) => {
  try {
    localStorage.setItem(STORAGE_KEYS.COMPANY_ID, company.cid);
    localStorage.setItem(STORAGE_KEYS.COMPANY_NAME, company.company_name);
    localStorage.setItem(STORAGE_KEYS.REPORT_TYPE, company.report_type);
    localStorage.setItem(STORAGE_KEYS.ADMIN_MAIL, company.email);
    localStorage.setItem(STORAGE_KEYS.NO_OF_DEVICES, String(company.device_count));
    localStorage.setItem(STORAGE_KEYS.NO_OF_EMPLOYEES, String(company.employee_count));
    localStorage.setItem(STORAGE_KEYS.COMPANY_ADDRESS1, company.company_address_line1 || '');
    localStorage.setItem(STORAGE_KEYS.COMPANY_ADDRESS2, company.company_address_line2 || '');
    localStorage.setItem(STORAGE_KEYS.COMPANY_CITY, company.company_city || '');
    localStorage.setItem(STORAGE_KEYS.COMPANY_STATE, company.company_state || '');
    localStorage.setItem(STORAGE_KEYS.COMPANY_ZIP, company.company_zip_code || '');
    localStorage.setItem('companyZipCode', company.company_zip_code || '');
    localStorage.setItem('companyZip', company.company_zip_code || '');
    localStorage.setItem(STORAGE_KEYS.CUSTOMER_ADDRESS1, company.customer_address_line1 || '');
    localStorage.setItem(STORAGE_KEYS.CUSTOMER_ADDRESS2, company.customer_address_line2 || '');
    localStorage.setItem(STORAGE_KEYS.CUSTOMER_CITY, company.customer_city || '');
    localStorage.setItem(STORAGE_KEYS.CUSTOMER_STATE, company.customer_state || '');
    localStorage.setItem(STORAGE_KEYS.CUSTOMER_ZIP_CODE, company.customer_zip_code || '');
    localStorage.setItem('lastSelectedCompany', company.cid);
    localStorage.setItem('primaryColor', company.primary_color || '');
    localStorage.setItem('secondaryColor', company.secondary_color || '');
    localStorage.setItem('isEmployeeTypeSelectionEnabled', company.is_employee_type_selection_enabled != null ? String(company.is_employee_type_selection_enabled) : '');
  } catch (error) {
    console.error('Error setting active company:', error);
  }
};

// Company-specific data cache management
const COMPANY_DATA_CACHE = {};

// Store company-specific data in memory cache
export const cacheCompanyData = (companyId, dataType, data) => {
  if (!COMPANY_DATA_CACHE[companyId]) {
    COMPANY_DATA_CACHE[companyId] = {};
  }
  COMPANY_DATA_CACHE[companyId][dataType] = data;
};

// Get cached company data
export const getCachedCompanyData = (companyId, dataType) => {
  return COMPANY_DATA_CACHE[companyId]?.[dataType] || null;
};

// Clear cache for a specific company
export const clearCompanyCache = (companyId) => {
  delete COMPANY_DATA_CACHE[companyId];
};

// Get company-specific data with caching
export const getCompanyData = async (companyId, dataType, fetchFunction) => {
  // Check cache first
  const cached = getCachedCompanyData(companyId, dataType);
  if (cached) return cached;
  
  // Fetch from API if not cached
  try {
    const data = await fetchFunction(companyId);
    cacheCompanyData(companyId, dataType, data);
    return data;
  } catch (error) {
    console.error(`Error fetching ${dataType} for company ${companyId}:`, error);
    return null;
  }
};

// Switch to a different company and load its data
// Switch to a different company and load its data
export const switchToCompany = async (companyId) => {
  try {
    const companiesStr = localStorage.getItem(STORAGE_KEYS.USER_COMPANIES);
    if (!companiesStr) throw new Error('No companies data found');
    
    const companies = JSON.parse(companiesStr);
    const selectedCompany = companies.find(c => c.cid === companyId);
    
    if (!selectedCompany) throw new Error('Company not found');
    
    // Set the active company data
    setActiveCompany(selectedCompany);
    
    // Pre-load essential company data
    await Promise.allSettled([
      getCompanyData(companyId, 'devices', getAllDevices),
      getCompanyData(companyId, 'employees', (cid) => api.get(`${API_BASE}/employee/get_all/${cid}`)),
      getCompanyData(companyId, 'reports', (cid) => getAllReportEmails(cid))
    ]);
    
    // Trigger a custom event to notify components of company change
    window.dispatchEvent(new CustomEvent('companyChanged', {
      detail: { company: selectedCompany, companyId }
    }));
    
    return selectedCompany;
  } catch (error) {
    console.error('Error switching company:', error);
    throw error;
  }
};

// Get all companies for the current user
export const getUserCompaniesFromStorage = () => {
  try {
    const companiesStr = localStorage.getItem(STORAGE_KEYS.USER_COMPANIES);
    return companiesStr ? JSON.parse(companiesStr) : [];
  } catch (error) {
    console.error('Error getting user companies from storage:', error);
    return [];
  }
};

// Get currently active company
export const getCurrentCompany = () => {
  try {
    const companyId = localStorage.getItem(STORAGE_KEYS.COMPANY_ID);
    if (!companyId) return null;
    
    const companies = getUserCompaniesFromStorage();
    return companies.find(c => c.cid === companyId) || null;
  } catch (error) {
    console.error('Error getting current company:', error);
    return null;
  }
};

// Logout
export const logout = () => {
  // Clear API cache
  clearApiCache();
  
  Object.values(STORAGE_KEYS).forEach(key => localStorage.removeItem(key));
  const legacyKeys = ['customId', 'customerID', 'firstName', 'lastName', 'address', 'phone', 'email', 'passwordDecryptedValue'];
  legacyKeys.forEach(key => localStorage.removeItem(key));
  // Clear owner-specific data
  const ownerKeys = ['companies', 'auth_id', 'first_name', 'last_name', 'phone_number', 'is_verified', 'employment_type', 'lastSelectedCompany', 'companyZipCode', 'companyZip', 'employmentType'];
  ownerKeys.forEach(key => localStorage.removeItem(key));
};

// Retrieve stored owner data
export const getStoredOwnerData = () => {
  try {
    const adminType = localStorage.getItem('admin_type');
    const companiesStr = localStorage.getItem('companies');
    const companies = companiesStr ? JSON.parse(companiesStr) : null;
    
    return {
      admin_type: adminType,
      companies: companies
    };
  } catch (error) {
    console.error('Error retrieving owner data:', error);
    return null;
  }
};

// Supabase functions
export const supabaseSignIn = async (email, password) => {
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    console.log('Supabase response:', { data, error });
    if (error) return { success: false, error: error.message };
    if (data?.user && data?.session) {
      console.log('Session data:', data.session);
      localStorage.setItem(STORAGE_KEYS.USER_EMAIL, data.user.email);
      localStorage.setItem(STORAGE_KEYS.USER_ID, data.user.id);
      localStorage.setItem(STORAGE_KEYS.AUTH_METHOD, 'supabase');
      
      
      return { success: true, user: data.user, session: data.session };
    }
    console.log('No user or session data');
    return { success: false, error: 'No user data returned' };
  } catch (error) {
    console.log('supabaseSignIn error:', error);
    return { success: false, error: error.message };
  }
};

export const supabaseSignOut = async () => {
  try {
    const { error } = await supabase.auth.signOut();
    if (error) return { success: false, error: error.message };
    localStorage.clear();
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
};




export const getAllDevices = async (companyId) => {
  try {
    const data = await api.get(`${API_BASE}/device/get_all/${companyId}`);
    return Array.isArray(data) ? data : [data];
  } catch (error) {
    console.error('Error fetching all devices:', error);
    return [];
  }
};

export const createDevice = async (deviceData) => {
  try {
    const result = await api.post(`${API_BASE}/device/create`, deviceData);
    // Clear cache after successful creation to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error creating device:', error);
    throw error;
  }
};

export const deleteDevice = async (accessKey, companyId) => {
  try {
    const result = await api.put(`${API_BASE}/device/delete/${accessKey}/${companyId}/Admin`);
    // Clear cache after successful deletion to ensure fresh data on next fetch
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error deleting device:', error);
    throw error;
  }
};






// ============================================
// Partner Functions
// ============================================

export const getPartnersByCompany = async (companyId) => {
  try {
    const data = await api.get(`${API_BASE}/partner/company/${companyId}`);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.error('Error fetching partners:', error);
    return [];
  }
};

export const getPartnerById = async (partnerId) => {
  return api.get(`${API_BASE}/partner/${partnerId}`);
};

export const createPartner = async (partnerData) => {
  try {
    const result = await api.post(`${API_BASE}/partner/create`, partnerData);
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error creating partner:', error);
    throw error;
  }
};

export const updatePartner = async (partnerId, partnerData) => {
  try {
    const result = await api.put(`${API_BASE}/partner/update/${partnerId}`, partnerData);
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error updating partner:', error);
    throw error;
  }
};

export const deletePartner = async (partnerId) => {
  try {
    const result = await api.put(`${API_BASE}/partner/delete/${partnerId}`);
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error deleting partner:', error);
    throw error;
  }
};

export const geocodeAddress = async (address) => {
  return api.get(`${API_BASE}/partner/geocode?address=${encodeURIComponent(address)}`);
};

// ============================================
// Assignment Functions
// ============================================

export const getAssignmentsByCompany = async (companyId, includeInactive = false) => {
  try {
    const data = await api.get(`${API_BASE}/assignment/company/${companyId}?include_inactive=${includeInactive}`);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.error('Error fetching assignments:', error);
    return [];
  }
};

export const getAssignmentsByEmployee = async (empId) => {
  try {
    const data = await api.get(`${API_BASE}/assignment/employee/${empId}`);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.error('Error fetching employee assignments:', error);
    return [];
  }
};

export const getAssignmentsByPartner = async (partnerId) => {
  try {
    const data = await api.get(`${API_BASE}/assignment/partner/${partnerId}`);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.error('Error fetching partner assignments:', error);
    return [];
  }
};

export const getAssignmentById = async (assignmentId) => {
  return api.get(`${API_BASE}/assignment/${assignmentId}`);
};

export const createAssignment = async (assignmentData) => {
  try {
    const result = await api.post(`${API_BASE}/assignment/create`, assignmentData);
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error creating assignment:', error);
    throw error;
  }
};

export const updateAssignment = async (assignmentId, assignmentData) => {
  try {
    const result = await api.put(`${API_BASE}/assignment/update/${assignmentId}`, assignmentData);
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error updating assignment:', error);
    throw error;
  }
};

export const deleteAssignment = async (assignmentId) => {
  try {
    const result = await api.put(`${API_BASE}/assignment/delete/${assignmentId}`);
    clearApiCache();
    return result;
  } catch (error) {
    console.error('Error deleting assignment:', error);
    throw error;
  }
};

// ============================================
// Subscription/Stripe Functions
// ============================================

/**
 * Create a Stripe Checkout session for subscription
 * @param {string} cid - Company ID
 * @param {string} priceId - Stripe Price ID
 * @param {number} quantity - Number of employees
 * @param {string} successUrl - URL to redirect after successful payment
 * @param {string} cancelUrl - URL to redirect if user cancels
 * @returns {Promise} - Checkout URL and session ID
 */
/**
 * Create Stripe checkout session for registration
 * @param {Object} registrationData
 * @param {string} registrationData.email
 * @param {string} registrationData.company_name
 * @param {number} registrationData.quantity - Number of employees
 * @param {string} registrationData.price_id
 * @param {number} [registrationData.trial_period_days=14] - Trial days (0 for no trial)
 * @param {string} registrationData.success_url
 * @param {string} registrationData.cancel_url
 */
export const createCheckoutSessionForRegistration = async (registrationData) => {
  try {
    const data = await api.post(`${API_BASE}/subscription/create-checkout-session-registration`, registrationData);
    return { success: true, data };
  } catch (error) {
    console.error('Create checkout session for registration error:', error);
    return { success: false, error: error.message };
  }
};

export const createCheckoutSession = async (cid, priceId, quantity, successUrl, cancelUrl) => {
  try {
    const data = await api.post(`${API_BASE}/subscription/create-checkout-session`, {
      cid,
      price_id: priceId,
      quantity,
      success_url: successUrl,
      cancel_url: cancelUrl
    });
    return { success: true, data };
  } catch (error) {
    console.error('Create checkout session error:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Get all available subscription plans
 * @returns {Promise} - List of subscription plans
 */
export const getSubscriptionPlans = async () => {
  try {
    const data = await api.get(`${API_BASE}/subscription/plans`);
    return { success: true, plans: data.plans };
  } catch (error) {
    console.error('Get subscription plans error:', error);
    return { success: false, error: error.message, plans: [] };
  }
};

/**
 * Get subscription status for a company
 * @param {string} cid - Company ID
 * @returns {Promise} - Subscription status including trial info
 */
export const getSubscriptionStatus = async (cid) => {
  try {
    const data = await api.get(`${API_BASE}/subscription/status/${cid}`);
    return { success: true, data };
  } catch (error) {
    console.error('Get subscription status error:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Cancel subscription
 * @param {string} cid - Company ID
 * @param {boolean} atPeriodEnd - If true, cancel at end of billing period. If false, cancel immediately.
 * @returns {Promise} - Cancellation result
 */
export const cancelSubscription = async (cid, atPeriodEnd = true) => {
  try {
    const data = await api.post(`${API_BASE}/subscription/cancel/${cid}`, {
      at_period_end: atPeriodEnd
    });
    return { success: true, data };
  } catch (error) {
    console.error('Cancel subscription error:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Change subscription plan (upgrade/downgrade)
 * @param {string} cid - Company ID
 * @param {string} newPriceId - New Stripe Price ID
 * @param {number} quantity - Optional new employee count
 * @returns {Promise} - Plan change result
 */
export const changeSubscriptionPlan = async (cid, newPriceId, quantity = null) => {
  try {
    const requestData = { new_price_id: newPriceId };
    if (quantity !== null) {
      requestData.quantity = quantity;
    }

    const data = await api.post(`${API_BASE}/subscription/change-plan/${cid}`, requestData);
    return { success: true, data };
  } catch (error) {
    console.error('Change subscription plan error:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Create Stripe Customer Portal session
 * @param {string} cid - Company ID
 * @param {string} returnUrl - URL to redirect after portal session
 * @returns {Promise} - Portal URL
 */
export const createCustomerPortalSession = async (cid, returnUrl) => {
  try {
    const data = await api.post(`${API_BASE}/subscription/customer-portal/${cid}`, {
      return_url: returnUrl
    });
    return { success: true, portalUrl: data.portal_url };
  } catch (error) {
    console.error('Create customer portal session error:', error);
    return { success: false, error: error.message };
  }
};


/**
 * Get company invoices with date range filter
 */
export const getCompanyInvoices = async (cid, months = 6) => {
  try {
    const data = await api.get(`${API_BASE}/subscription/invoices/${cid}?months=${months}`);
    return { success: true, data };
  } catch (error) {
    console.error('Get company invoices error:', error);
    return { success: false, error: error.message, data: { invoices: [], total_count: 0 } };
  }
};


/**
 * Create a pending registration (Step 1 of new webhook-based registration flow)
 * Saves registration data before Stripe payment
 * @param {Object} registrationData - Registration form data
 * @param {File} companyLogoFile - Company logo file (optional)
 * @returns {Promise} - registration_id to use for checkout session
 */
export const createPendingRegistration = async (registrationData, companyLogoFile = null) => {
  try {
    const formData = new FormData();

    // Add registration_data as JSON string
    formData.append('registration_data', JSON.stringify(registrationData));

    // Add company_logo file if provided
    if (companyLogoFile) {
      formData.append('company_logo', companyLogoFile);
    }

    const response = await fetch(`${API_BASE}/auth/pending-registration`, {
      method: 'POST',
      body: formData
      // Note: Don't set Content-Type header - browser will set it automatically with boundary
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.detail || `HTTP ${response.status}`);
    }

    const data = await response.json();
    return { success: true, data };
  } catch (error) {
    console.error('Create pending registration error:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Get user's contact information for adding additional companies
 * @param {string} email - User's email address
 * @returns {Promise<{success: boolean, data?: object, error?: string}>}
 */
export const getUserContactInfo = async (email) => {
  const accessToken = localStorage.getItem("access_token");

  try {
    const response = await fetch(`${API_BASE}/auth/user-contact-info?email=${encodeURIComponent(email)}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      }
    });

    const data = await response.json();

    if (!response.ok) {
      return {
        success: false,
        error: data.detail || 'Failed to fetch user contact info'
      };
    }

    return {
      success: true,
      data: data
    };
  } catch (error) {
    console.error('getUserContactInfo error:', error);
    return {
      success: false,
      error: error.message || 'Network error fetching user contact info'
    };
  }
};

// Salary reports are deliberately live: each request recalculates values from
// the latest active attendance records, including subsequent report edits.
export const getCurrentSalaryReport = (companyId) =>
  api.request(`${API_BASE}/salary-report/company/${companyId}/current`);

export const getSalaryReportHistory = (companyId) =>
  api.request(`${API_BASE}/salary-report/company/${companyId}/history`);

export const getSalaryReportPeriod = (companyId, startDate, endDate) =>
  api.request(`${API_BASE}/salary-report/company/${companyId}/period?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`);

// Check-In Reminder API functions
export const getReminderRecipients = async (cId) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/checkin-reminder/${cId}/recipients`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  }).then(r => r.json());
};

export const addReminderRecipient = async (cId, email, recipientType) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/checkin-reminder/${cId}/recipients`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, recipient_type: recipientType })
  }).then(r => r.json());
};

export const removeReminderRecipient = async (cId, recipientId) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/checkin-reminder/${cId}/recipients/${recipientId}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  }).then(r => r.json());
};

export const getRecoveryTrackerRecipients = async (cId) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/recovery-tracker/${cId}/recipients`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  }).then(r => r.json());
};

export const addRecoveryTrackerRecipient = async (cId, email, recipientType) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/recovery-tracker/${cId}/recipients`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, recipient_type: recipientType })
  }).then(r => r.json());
};

export const removeRecoveryTrackerRecipient = async (cId, recipientId) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/recovery-tracker/${cId}/recipients/${recipientId}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  }).then(r => r.json());
};

export const getCompanyNotificationCC = async (cId) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/notification-settings/company/${cId}/cc`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  }).then(r => r.json());
};

export const addCompanyNotificationCC = async (cId, email) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/notification-settings/company/${cId}/cc`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ cc_email: email })
  }).then(r => r.json());
};

export const removeCompanyNotificationCC = async (cId, ccId) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/notification-settings/company/${cId}/cc/${ccId}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  }).then(r => r.json());
};

export const getCompanyPageSettings = async (cId) => {
  const accessToken = localStorage.getItem("access_token");
  return fetch(`${API_BASE}/company/${cId}/settings`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  }).then(r => r.json());
};

export const fetchReportHistory = async (recordId) => {
  return api.get(
    `${API_BASE}/dailyreport/history/${encodeURIComponent(recordId)}`
  );
};

export const getWeeklyReportCurrent = (companyId) =>
  api.request(`${API_BASE}/weekly-time-report/company/${companyId}/current`);

export const getWeeklyReportHistory = (companyId) =>
  api.request(`${API_BASE}/weekly-time-report/company/${companyId}/history`);

export const getWeeklyReportPeriod = (companyId, startDate, endDate) =>
  api.request(`${API_BASE}/weekly-time-report/company/${companyId}/period?start_date=${startDate}&end_date=${endDate}`);

// Setup Token Exchange (Centralized link handling)
export const exchangeSetupToken = async (setupToken) => {
  const response = await fetch(`${API_BASE}/auth/exchange-setup-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setup_token: setupToken })
  });
  if (!response.ok) {
    throw new Error('Invalid or expired setup token');
  }
  return response.json();
};

export const completeSetup = async (setupToken) => {
  await fetch(`${API_BASE}/auth/complete-setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setup_token: setupToken })
  }).catch(() => {});  // Best-effort, don't block UX on failure
};

export const getAssignmentReport = async (assignmentId) => {
  try {
    const data = await api.get(`${API_BASE}/dailyreport/assignment/${assignmentId}`);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
};
