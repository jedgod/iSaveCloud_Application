import * as Yup from "yup";

export const registerDeviceSchema = Yup.object().shape({
  firstName: Yup.string().trim().min(2).required("First name is required"),
  middleName: Yup.string().trim().optional(),
  lastName: Yup.string().trim().min(2).required("Last name is required"),

  addressLine1: Yup.string().trim().required("Address line 1 is required"),
  addressLine2: Yup.string().trim().optional(),
  zipCode: Yup.string().trim().required("ZIP/Postal code is required"),
  city: Yup.string().trim().required("City is required"),
  state: Yup.string().trim().optional(),
  country: Yup.string().trim().required("Country is required"),
  countryCode: Yup.string().trim().required("Country code is required"),

  phoneNumber: Yup.string().trim().required("Phone number is required"),
  altPhoneNumber: Yup.string().trim().optional(),

  deviceType: Yup.string()
    .oneOf(["smartphone", "tablet", "smartwatch", "laptop", "other", ""])
    .required("Device type is required"),

  brand: Yup.string().trim().optional(),
  modelNumber: Yup.string().trim().required("Model number is required"),
  serialNumber: Yup.string().trim().optional(),

  imei: Yup.string()
    .trim()
    .matches(/^\d{15}$/, "IMEI must be exactly 15 digits")
    .optional()
    .nullable(),

  meid: Yup.string()
    .trim()
    .matches(/^[A-Fa-f0-9]{14,18}$/, "Invalid MEID format")
    .optional()
    .nullable(),

  esn: Yup.string()
    .trim()
    .matches(/^[A-Fa-f0-9]{8,11}$/, "Invalid ESN format")
    .optional()
    .nullable(),

  photoUri: Yup.string().nullable().required("Device owner photo is required"),
  proofOfPurchaseUri: Yup.string().nullable().optional(),
});