import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Image,
  Alert,
  ActivityIndicator,
  Platform,
  StyleSheet,
  KeyboardAvoidingView,
  TouchableWithoutFeedback,
  Keyboard,
  TextInput,
} from 'react-native';
import { Formik } from 'formik';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Picker } from '@react-native-picker/picker';
import CountryPicker, { Country } from 'react-native-country-picker-modal';
import { TextInputMask } from 'react-native-masked-text';
import { MaterialIcons, Ionicons } from '@expo/vector-icons';
import { registerDeviceSchema } from '../validation/registerDevice.schema';
import { RegisterDeviceFormValues } from '../types/device.types';

interface Props {
  onSubmit: (values: RegisterDeviceFormValues) => Promise<void>;
  onCancel: () => void;
  initialValues?: Partial<RegisterDeviceFormValues>;
}

export default function RegisterDeviceScreen({
  onSubmit,
  onCancel,
  initialValues = {},
}: Props) {
  const [loading, setLoading] = useState(false);
  const [countryData, setCountryData] = useState<Country | null>(null);

  useEffect(() => {
    (async () => {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Required',
          'This app needs access to your photo library to upload identification.',
          [{ text: 'OK' }]
        );
      }
    })();
  }, []);

  const pickAndProcessImage = async (setFieldValue: (field: string, value: string | null) => void) => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });

      if (result.canceled || !result.assets?.length) return;

      const asset = result.assets[0];
      const manipulated = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 600 } }],
        { compress: 0.75, format: ImageManipulator.SaveFormat.JPEG }
      );

      setFieldValue('photoUri', manipulated.uri);
    } catch {
      Alert.alert('Error', 'Failed to process image. Please try again.');
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex1}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <Formik<RegisterDeviceFormValues>
          initialValues={{
            firstName: '',
            middleName: '',
            lastName: '',
            addressLine1: '',
            addressLine2: '',
            zipCode: '',
            city: '',
            state: '',
            country: 'Germany',
            countryCode: 'DE',
            phoneNumber: '+49 ',
            altPhoneNumber: '',
            deviceType: '',
            brand: '',
            modelNumber: '',
            serialNumber: '',
            imei: '',
            meid: '',
            esn: '',
            photoUri: null,
            proofOfPurchaseUri: null,
            ...initialValues,
          }}
          validationSchema={registerDeviceSchema}
          onSubmit={async (values, { setSubmitting }) => {
            setLoading(true);
            try {
              await onSubmit(values);
              Alert.alert('Success', 'Device registered successfully!');
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to register device.');
            } finally {
              setLoading(false);
              setSubmitting(false);
            }
          }}
        >
          {({
            handleChange,
            handleBlur,
            handleSubmit,
            values,
            errors,
            touched,
            setFieldValue,
            isSubmitting,
          }) => (
            <ScrollView
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.header}>Device Registration</Text>

              <View style={styles.photoSection}>
                <Text style={styles.labelRequired}>Passport Photo (600x600 recommended)</Text>

                <TouchableOpacity
                  style={styles.photoUploadContainer}
                  onPress={() => pickAndProcessImage(setFieldValue)}
                >
                  {values.photoUri ? (
                    <>
                      <Image source={{ uri: values.photoUri }} style={styles.photoPreview} />
                      <TouchableOpacity
                        style={styles.removePhotoButton}
                        onPress={() => setFieldValue('photoUri', null)}
                      >
                        <Ionicons name="close-circle" size={28} color="#ff3b30" />
                      </TouchableOpacity>
                    </>
                  ) : (
                    <View style={styles.uploadPlaceholder}>
                      <MaterialIcons name="photo-camera" size={48} color="#007aff" />
                      <Text style={styles.uploadText}>Tap to select photo</Text>
                      <Text style={styles.uploadSubText}>600 x 600 pixels - JPG/PNG</Text>
                    </View>
                  )}
                </TouchableOpacity>

                {touched.photoUri && errors.photoUri && (
                  <Text style={styles.errorText}>{errors.photoUri}</Text>
                )}
              </View>

              <Text style={styles.sectionTitle}>Personal Information</Text>

              <View style={styles.row}>
                <View style={styles.halfField}>
                  <Text style={styles.labelRequired}>First Name</Text>
                  <TextInput
                    style={styles.input}
                    value={values.firstName}
                    onChangeText={handleChange('firstName')}
                    onBlur={handleBlur('firstName')}
                    autoCapitalize="words"
                  />
                  {touched.firstName && errors.firstName && (
                    <Text style={styles.errorText}>{errors.firstName}</Text>
                  )}
                </View>

                <View style={styles.halfField}>
                  <Text style={styles.label}>Middle Name</Text>
                  <TextInput
                    style={styles.input}
                    value={values.middleName}
                    onChangeText={handleChange('middleName')}
                    onBlur={handleBlur('middleName')}
                    autoCapitalize="words"
                  />
                </View>
              </View>

              <Text style={styles.labelRequired}>Last Name</Text>
              <TextInput
                style={styles.input}
                value={values.lastName}
                onChangeText={handleChange('lastName')}
                onBlur={handleBlur('lastName')}
                autoCapitalize="words"
              />
              {touched.lastName && errors.lastName && (
                <Text style={styles.errorText}>{errors.lastName}</Text>
              )}

              <Text style={styles.sectionTitle}>Address</Text>

              <Text style={styles.labelRequired}>Address Line 1</Text>
              <TextInput
                style={styles.input}
                value={values.addressLine1}
                onChangeText={handleChange('addressLine1')}
                onBlur={handleBlur('addressLine1')}
              />

              <Text style={styles.label}>Address Line 2</Text>
              <TextInput
                style={styles.input}
                value={values.addressLine2}
                onChangeText={handleChange('addressLine2')}
                onBlur={handleBlur('addressLine2')}
              />

              <View style={styles.row}>
                <View style={styles.thirdField}>
                  <Text style={styles.labelRequired}>ZIP / Postal Code</Text>
                  <TextInput
                    style={styles.input}
                    value={values.zipCode}
                    onChangeText={handleChange('zipCode')}
                    onBlur={handleBlur('zipCode')}
                  />
                </View>

                <View style={styles.twoThirdField}>
                  <Text style={styles.labelRequired}>City</Text>
                  <TextInput
                    style={styles.input}
                    value={values.city}
                    onChangeText={handleChange('city')}
                    onBlur={handleBlur('city')}
                  />
                </View>
              </View>

              <Text style={styles.label}>State / Province</Text>
              <TextInput
                style={styles.input}
                value={values.state}
                onChangeText={handleChange('state')}
                onBlur={handleBlur('state')}
              />

              <Text style={styles.labelRequired}>Country</Text>
              <View style={styles.countryPickerWrapper}>
                <CountryPicker
                  withFilter
                  withFlag
                  withCallingCode
                  withAlphaFilter
                  withCountryNameButton
                  preferredCountries={['DE', 'US', 'GB', 'CA']}
                  onSelect={(country: Country) => {
                    setCountryData(country);
                    setFieldValue('country', country.name);
                    setFieldValue('countryCode', country.cca2);
                    if (country.callingCode?.length) {
                      setFieldValue('phoneNumber', `+${country.callingCode[0]} `);
                    }
                  }}
                  countryCode={countryData?.cca2 || 'DE'}
                >
                  <View style={styles.countryButton}>
                    <Text style={styles.countryText}>
                      {countryData?.name || values.country} (+{countryData?.callingCode?.[0] || '49'})
                    </Text>
                    <MaterialIcons name="arrow-drop-down" size={24} color="#666" />
                  </View>
                </CountryPicker>
              </View>

              <Text style={styles.sectionTitle}>Contact Information</Text>

              <Text style={styles.labelRequired}>Phone Number</Text>
              <TextInputMask
                type={'cel-phone'}
                options={{
                  maskType: 'INTERNATIONAL',
                  withDDD: true,
                  dddMask: '+99 (99) 99999-9999',
                }}
                style={styles.input}
                value={values.phoneNumber}
                onChangeText={handleChange('phoneNumber')}
                keyboardType="phone-pad"
              />

              <Text style={styles.label}>Alternative Phone</Text>
              <TextInputMask
                type={'cel-phone'}
                options={{
                  maskType: 'INTERNATIONAL',
                  withDDD: true,
                  dddMask: '+99 (99) 99999-9999',
                }}
                style={styles.input}
                value={values.altPhoneNumber}
                onChangeText={handleChange('altPhoneNumber')}
                keyboardType="phone-pad"
              />

              <Text style={styles.sectionTitle}>Device Information</Text>

              <Text style={styles.label}>Device Type</Text>
              <Picker
                selectedValue={values.deviceType}
                onValueChange={(itemValue) => setFieldValue('deviceType', itemValue)}
                style={styles.picker}
              >
                <Picker.Item label="Select Type" value="" />
                <Picker.Item label="Smartphone" value="smartphone" />
                <Picker.Item label="Tablet" value="tablet" />
                <Picker.Item label="Smartwatch" value="smartwatch" />
                <Picker.Item label="Laptop" value="laptop" />
                <Picker.Item label="Other" value="other" />
              </Picker>

              <Text style={styles.label}>Brand</Text>
              <TextInput
                style={styles.input}
                value={values.brand}
                onChangeText={handleChange('brand')}
                placeholder="e.g. Samsung"
              />

              <Text style={styles.label}>Model Number</Text>
              <TextInput
                style={styles.input}
                value={values.modelNumber}
                onChangeText={handleChange('modelNumber')}
                placeholder="e.g. SM-A032F"
              />

              <Text style={styles.label}>Serial Number</Text>
              <TextInput
                style={styles.input}
                value={values.serialNumber}
                onChangeText={handleChange('serialNumber')}
                placeholder="Enter serial number"
              />

              <Text style={styles.label}>IMEI (15 digits)</Text>
              <TextInput
                style={styles.input}
                value={values.imei}
                onChangeText={handleChange('imei')}
                keyboardType="numeric"
                maxLength={15}
                placeholder="Enter device IMEI"
              />
              {touched.imei && errors.imei && <Text style={styles.errorText}>{errors.imei}</Text>}

              <Text style={styles.label}>MEID</Text>
              <TextInput
                style={styles.input}
                value={values.meid}
                onChangeText={handleChange('meid')}
                placeholder="Enter MEID if applicable"
              />
              {touched.meid && errors.meid && <Text style={styles.errorText}>{errors.meid}</Text>}

              <Text style={styles.label}>ESN / MEID</Text>
              <TextInput
                style={styles.input}
                value={values.esn}
                onChangeText={handleChange('esn')}
                placeholder="Enter ESN if applicable"
              />
              {touched.esn && errors.esn && <Text style={styles.errorText}>{errors.esn}</Text>}

              <View style={styles.buttonContainer}>
                <TouchableOpacity
                  style={[styles.button, styles.cancelButton]}
                  onPress={onCancel}
                  disabled={loading || isSubmitting}
                >
                  <Text style={styles.buttonTextCancel}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.button, styles.submitButton]}
                  onPress={() => handleSubmit()}
                  disabled={loading || isSubmitting}
                >
                  {loading || isSubmitting ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.buttonTextSubmit}>Register Device</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}
        </Formik>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1, backgroundColor: '#f8f9fa' },
  scrollContent: { padding: 20, paddingBottom: 40 },
  header: {
    fontSize: 26,
    fontWeight: '700',
    color: '#1a1a1a',
    textAlign: 'center',
    marginBottom: 28,
  },
  photoSection: { alignItems: 'center', marginBottom: 32 },
  labelRequired: {
    fontSize: 15,
    fontWeight: '600',
    color: '#333',
    marginBottom: 6,
  },
  label: {
    fontSize: 15,
    fontWeight: '500',
    color: '#444',
    marginTop: 16,
    marginBottom: 6,
  },
  photoUploadContainer: {
    width: 160,
    height: 160,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#f0f4f8',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#d0d7e0',
    borderStyle: 'dashed',
  },
  photoPreview: { width: '100%', height: '100%' },
  removePhotoButton: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 14,
  },
  uploadPlaceholder: { alignItems: 'center' },
  uploadText: { marginTop: 12, fontSize: 16, color: '#007aff', fontWeight: '600' },
  uploadSubText: { fontSize: 12, color: '#888', marginTop: 4 },
  sectionTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#222',
    marginTop: 28,
    marginBottom: 12,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  halfField: { width: '48%' },
  thirdField: { width: '32%' },
  twoThirdField: { width: '66%' },
  input: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    backgroundColor: '#fff',
  },
  picker: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    backgroundColor: '#fff',
  },
  countryPickerWrapper: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    backgroundColor: '#fff',
  },
  countryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  countryText: { fontSize: 16, color: '#333' },
  errorText: { color: '#ef4444', fontSize: 13, marginTop: 4 },
  buttonContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 40,
    gap: 16,
  },
  button: {
    flex: 1,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitButton: { backgroundColor: '#3b82f6' },
  cancelButton: {
    backgroundColor: '#f3f4f6',
    borderWidth: 1,
    borderColor: '#d1d5db',
  },
  buttonTextSubmit: { color: 'white', fontSize: 16, fontWeight: '600' },
  buttonTextCancel: { color: '#374151', fontSize: 16, fontWeight: '600' },
});