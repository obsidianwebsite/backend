const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');

const ALLOWED_FOLDERS = new Set([
  'otb_kyc_verifications',
  'otb_branding',
  'otb_avatars',
  'otb_documents'
]);

const DATA_URI_IMAGE_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

/**
 * Upload identity verification image / passport / KYC document to Cloudinary
 * POST /api/v1/upload/kyc
 */
async function uploadKycImage(req, res) {
  try {
    const { image, folder } = req.body || {};

    if (!image || typeof image !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'No image data provided for upload.'
      });
    }

    const trimmedImage = image.trim();
    if (!DATA_URI_IMAGE_REGEX.test(trimmedImage)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid image format. Only base64 PNG, JPEG, WEBP, or GIF data URIs are permitted.'
      });
    }

    // Limit decoded payload to ~5 MB
    if (trimmedImage.length > 7 * 1024 * 1024) {
      return res.status(413).json({
        success: false,
        message: 'Image exceeds maximum allowed size of 5MB.'
      });
    }

    const safeFolder = (typeof folder === 'string' && ALLOWED_FOLDERS.has(folder.trim()))
      ? folder.trim()
      : 'otb_kyc_verifications';

    if (isCloudinaryConfigured()) {
      console.log('☁️ [Cloudinary] Uploading KYC document to Cloudinary CDN...');
      const uploadResult = await cloudinary.uploader.upload(trimmedImage, {
        folder: safeFolder,
        resource_type: 'image',
        transformation: [
          { width: 1200, height: 1200, crop: 'limit' },
          { quality: 'auto', fetch_format: 'auto' }
        ]
      });

      console.log('✅ [Cloudinary] Upload successful! Secure URL:', uploadResult.secure_url);

      return res.status(200).json({
        success: true,
        message: 'KYC identity document uploaded successfully to Cloudinary.',
        url: uploadResult.secure_url,
        public_id: uploadResult.public_id,
        format: uploadResult.format,
        provider: 'cloudinary'
      });
    } else {
      console.warn('⚠️ [Cloudinary] CLOUDINARY_URL or CLOUDINARY_CLOUD_NAME is not configured in backend environment variables. Falling back to direct safe image storage.');
      
      return res.status(200).json({
        success: true,
        message: 'Image received successfully (Cloudinary credentials pending in backend environment).',
        url: trimmedImage,
        provider: 'fallback'
      });
    }
  } catch (err) {
    console.error('❌ [Cloudinary Upload Error]:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to upload image.'
    });
  }
}

module.exports = {
  uploadKycImage
};
