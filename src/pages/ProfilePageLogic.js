import { fetchEmployeeData } from "../api.js";

// Login and authentication logic
export const initializeUserSession = async () => {
  const companyId = localStorage.getItem("companyID") || "";
  const customerId = localStorage.getItem("customerID") || "";
  const userType = localStorage.getItem("adminType") || "";

  let adminDetails = null;
  const storedAdmin = localStorage.getItem("loggedAdmin");

  // If loggedAdmin doesn't exist and user is Admin/SuperAdmin, fetch it
  if (!storedAdmin && (userType === "Admin" || userType === "SuperAdmin")) {
    try {
      const employeeData = await fetchEmployeeData();
      const allEmployees = Array.isArray(employeeData) ? employeeData : [];
      const adminLevel = userType === "Admin" ? 1 : 2;
      const adminMail = localStorage.getItem("adminMail")?.toLowerCase();

      const matchedAdmin = allEmployees.find(
        emp => emp.IsAdmin === adminLevel &&
          (emp.Email?.toLowerCase() === adminMail || emp.email?.toLowerCase() === adminMail)
      );

      if (matchedAdmin) {
        adminDetails = matchedAdmin;
      }
    } catch (error) {
      adminDetails = null;
    }
  } else if (storedAdmin) {
    adminDetails = JSON.parse(storedAdmin);
  }

  return {
    companyId,
    customerId,
    userType,
    adminDetails
  };
};

// Load user profile data from localStorage (matching Profile.jsx structure)
// Loads personal/admin info from adminDetails (employee record) or localStorage.
// Company data is now fetched from GET /company/{cid} in Profile.jsx — not here.
export const loadProfileData = (adminDetails) => {
  let formData = {
    firstName: localStorage.getItem("firstName") || "",
    lastName: localStorage.getItem("lastName") || "",
    email: localStorage.getItem("adminMail") || "",
    phone: localStorage.getItem("phone") || localStorage.getItem("phone_number") || "",
    customerStreet: "",
    customerStreet2: "",
    customerCity: "",
    customerState: "",
    customerZip: "",
    adminPin: "",
    decryptedPassword: "",
  };

  if (adminDetails) {
    formData.firstName = adminDetails.first_name || adminDetails.FName || formData.firstName;
    formData.lastName = adminDetails.last_name || adminDetails.LName || formData.lastName;
    formData.email = adminDetails.email || formData.email;
    formData.phone = adminDetails.phone_number || formData.phone;
    formData.adminPin = adminDetails.pin || adminDetails.Pin || "";
    formData.customerStreet = adminDetails.customer_address_line1 || "";
    formData.customerStreet2 = adminDetails.customer_address_line2 || "";
    formData.customerCity = adminDetails.customer_city || "";
    formData.customerState = adminDetails.customer_state || "";
    formData.customerZip = adminDetails.customer_zip_code || "";

    // Keep userName in sync
    const fullName = `${formData.firstName} ${formData.lastName}`.trim();
    if (fullName) localStorage.setItem("userName", fullName);
  }

  return formData;
};

// Authentication check (matching Profile.jsx requirements)
export const isUserAuthenticated = () => {
  const companyId = localStorage.getItem("companyID");
  const userType = localStorage.getItem("adminType");

  // Basic check - must have companyId and userType
  if (!companyId || !userType) {
    return false;
  }

  // For Admin/SuperAdmin, check if we have adminMail
  if (userType === "Admin" || userType === "SuperAdmin") {
    const adminMail = localStorage.getItem("adminMail");
    return !!adminMail;
  }

  // For other users, check customerId
  const customerId = localStorage.getItem("customerID");
  return !!customerId;
};

// Logout function
export const logoutUser = () => {
  localStorage.removeItem("companyID");
  localStorage.removeItem("customerID");
  localStorage.removeItem("adminType");

  localStorage.removeItem("adminMail");
  localStorage.removeItem("username");
  localStorage.removeItem("password");
};